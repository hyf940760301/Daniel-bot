# -*- coding: utf-8 -*-
"""intel 模块：内容情报（读链复用既有仪器 `daniel_intel.py` 的只读子命令）。

读链口径（TICKET-150）：仪器 `--json` 出**读结果信封**（`daniel.read.v1`），本模块用
`read_instrument` 直接消费 —— `data` 是服务端原样返回的业务载荷（键与仪器口径逐字一致），
`read` 带条数、分页游标与"是否被收窄"的标注。
旧版仪器把 JSON 截到 12000 字符，CLI 只能抢救出第 1 条完整动作 —— 现在取的是全量。

分页口径（不含任何业务判据，只搬事实）：
  · 不给 `--limit`：`actions` 一次取全量（实测 40 条），`read.truncated=false`；
  · 给了 `--limit N`：取前 N 条，`read.truncated=true` ＋ `read.paging.nextCursor`；
  · 想接着取：仪器侧用 `--offset`（本工序已接好透传，CLI 的 `--offset` 待 schema 注册，
    见回报「留给总监的注册项」）；在那之前可用 `--status` 按状态分批取。
"""
from ..runtime import load_capability, new_client, read_instrument
from ._common import append_flag, append_repeat, live_managed_write

BOARD = "intel"
SCRIPT = "daniel_intel.py"


def _argv(ctx, subcommand):
    d = new_client(verbose=ctx.verbose)
    bid = d.resolve_brand_ref(ctx.require("--brand"))["id"]
    argv = [subcommand, "--brand", str(bid), "--json"]
    append_flag(argv, "--max-chars", ctx.get("max_chars"))       # 字符预算：不设即为不限
    return argv


def _read(ctx, subcommand, route, *, with_limit=False, with_offset=False):
    argv = _argv(ctx, subcommand)
    if with_limit:
        append_flag(argv, "--limit", ctx.get("limit"))
    if with_offset:
        append_flag(argv, "--offset", ctx.get("offset"))
    return read_instrument(ctx, SCRIPT, argv, route=route)


def cmd_actions(ctx):
    argv = _argv(ctx, "actions")
    append_repeat(argv, "--status", ctx.get("status"))
    append_flag(argv, "--limit", ctx.get("limit"))
    append_flag(argv, "--offset", ctx.get("offset"))
    ctx.progress("正在读取待办动作")
    return read_instrument(ctx, SCRIPT, argv, route="actionCenter.actions.list")


def cmd_keywords(ctx):
    ctx.progress("正在读取追踪中的关键词")
    return _read(ctx, "keywords", "actionCenter.keywords.listKeywords")


def cmd_topics(ctx):
    ctx.progress("正在读取选题清单")
    return _read(ctx, "topics", "actionCenter.topics.list")


def cmd_reviews(ctx):
    ctx.progress("正在读取内容审核单")
    return _read(ctx, "reviews", "actionCenter.reviews.list")


def shape_intel_status(payload):
    """`intelligence.status` → 业务字段：本周能不能生成、采集任务跑到哪、卡点是什么。"""
    d = payload if isinstance(payload, dict) else {}
    out = {}
    for key, label in (("weekKey", "周次"), ("country", "市场"), ("eligible", "可以生成")):
        if d.get(key) is not None:
            out[label] = d[key]
    insight = d.get("insight")
    out["周洞察"] = insight if insight not in (None, "") else "（本轮还没生成）"
    blockers = d.get("blockers")
    out["卡点"] = blockers if isinstance(blockers, list) else []
    tasks = d.get("collectionTasks")
    shaped = {}
    if isinstance(tasks, dict):
        for kind, t in tasks.items():
            if isinstance(t, dict):
                shaped[str(kind)] = {"状态": t.get("status"), "进度": t.get("progress"),
                                     "最后心跳": t.get("heartbeatAt") or t.get("updatedAt")}
    out["采集任务"] = shaped
    return out

def cmd_status(ctx):
    argv = ["status", "--brand", str(_brand_id(ctx)), "--json"]
    ctx.progress("正在读取每周洞察的状态")
    return read_instrument(ctx, SCRIPT, argv, route="actionCenter.intelligence.status",
                           shape=shape_intel_status)

HANDLERS = {
    "status": cmd_status,
    "actions": cmd_actions,
    "keywords": cmd_keywords,
    "topics": cmd_topics,
    "reviews": cmd_reviews,
}

def _scope(ctx, client):
    """品牌 + 4 键 scope（与前端 useBrandCategory 同源；country 缺省取档案第一个市场）。"""
    intel = load_capability("daniel_intel")
    brand = client.resolve_brand_ref(ctx.require("--brand"))
    scope = intel.resolve_scope(client, brand, country=ctx.get("country") or None,
                                category_profile_id=ctx.get("category_profile_id"))
    return brand, scope


def _plan_refresh(ctx, client):
    """只读解析品牌与 scope（不发任何生成）。"""
    b, scope = _scope(ctx, client)
    return {
        "targetName": b.get("name"), "brand": "%s(编号 %s)" % (b.get("name"), b.get("id")),
        "workspaceId": b.get("workspaceId"),
        "impact": "会在品牌「%s」的「%s」市场生成一份「每周洞察」（行动中心待办与选题的来源）："
                  "会真实调用生成并写库；本次请求数：**1 次发包**（intelligence.refresh）＋"
                  "1 次只读回读；额度用完时会被服务端拦下（不产生重复）"
                  % (b.get("name"), scope.get("country")),
        "changes": {"actionCenter.intelligence.refresh": scope},
    }


def _refresh_terminal(status):
    s = str(status or "").lower()
    if s in ("already_up_to_date", "completed", "done"):
        return "成功"
    if s in ("blocked", "weekly_quota_used", "failed", "error"):
        return "失败"
    return "进行中（非终态，**不算成功**）"


def _run_refresh(ctx, client, plan):
    """真跑：触发生成 → 一次只读回读 intelligence.status。"""
    _, scope = _scope(ctx, client)
    res = client.mutate("actionCenter.intelligence.refresh", scope) or {}
    status = str(res.get("status") or "")
    back = client.query("actionCenter.intelligence.status", scope)
    back = back if isinstance(back, dict) else {}
    terminal = _refresh_terminal(status)
    verified = bool(back)
    return {
        "mutation": {"route": "actionCenter.intelligence.refresh", "request": scope},
        "readback": {"verified": verified, "reason": "" if verified else "回读 intelligence.status 为空",
                     "detail": {"服务端状态": status or "未知", "卡点": res.get("blockers") or [],
                                "回读到周次": back.get("weekKey"),
                                "回读到周洞察": "已生成" if back.get("insight") else "还没生成",
                                "终态判定": terminal},
                     "how": "触发后用 actionCenter.intelligence.status 回读同一 scope"},
        "rolledBack": None,
        "rollbackNote": "生成类调用不可撤 ⇒ 不假装可逆；blocked／额度用尽时如实登记，不补跑",
        "terminal": terminal,
        "detail": {"服务端状态": status or "未知", "终态判定": terminal},
    }

WRITE_HANDLERS = {
    "refresh": live_managed_write(BOARD, "refresh", "生成一份每周洞察（会触发真实生成）",
                                  plan_fn=_plan_refresh, run_fn=_run_refresh,
                                  danger="会真实调用生成并写库（行动中心待办／选题的来源）"),
}
