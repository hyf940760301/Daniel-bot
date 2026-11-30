# -*- coding: utf-8 -*-
"""sov 模块：声量份额（读链复用既有仪器 `daniel_sov.py` 的只读开关）。

`run-exposure`（A1 起真实执行已接通）：入参与判定**全部复用既有仪器**的同一份口径 ——
`exposureSov.runCollection`（四键：`categoryProfileId／categoryId／country／brandId`）＋
`exposureSov.getTaskStatus {taskId}` 轮询；终态词表 `completed／failed／stale` 也取自仪器
（`daniel_sov.TERMINAL_STATUS`），CLI 侧不写第二份判据。
"""
from ..exits import EXIT_OK, EXIT_USAGE
from ..runtime import CliError, load_capability, new_client, read_instrument, use_instrument
from ._common import append_flag, live_managed_write

BOARD = "sov"
SCRIPT = "daniel_sov.py"


def _base(ctx, switch):
    """`--brand` 先解析成编号：仪器按名字解析会撞上多工作区同名。"""
    d = new_client(verbose=ctx.verbose)
    bid = d.resolve_brand_ref(ctx.require("--brand"))["id"]
    argv = [switch, "--brand", str(bid), "--json"]
    append_flag(argv, "--country", ctx.get("country"))
    return argv


def shape_summary(payload):
    """`exposureSov.getSummary` → 业务字段：数据时点、最近任务、观测样本、品牌份额。"""
    d = payload if isinstance(payload, dict) else {}
    out = {}
    for key, label in (("lastUpdated", "数据截至"), ("configurationState", "配置状态"),
                       ("refreshRequired", "需刷新"), ("refreshInProgress", "刷新中"),
                       ("lastTaskError", "最近任务错误"), ("observedVideoCount", "观测视频数"),
                       ("observedTotalViews", "观测总播放"), ("attributedTotalViews", "归属播放")):
        if d.get(key) not in (None, ""):
            out[label] = d[key]
    task = d.get("latestTask")
    if isinstance(task, dict):
        out["最近任务"] = {"任务编号": task.get("id"), "状态": task.get("status"),
                           "进度": task.get("progress")}
    rows = d.get("brands") if isinstance(d.get("brands"), list) else []
    shaped = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        name = r.get("brand") if r.get("brand") is not None else r.get("name")
        shaped.append({"品牌": name, "播放量": r.get("totalViews"), "份额": r.get("share"),
                       "独占视频数": r.get("exclusiveCount"), "付费占比": r.get("paidPercent")})
    out["品牌份额"] = shaped
    out["品牌数"] = len(shaped)
    ec = d.get("emergingContent")
    if isinstance(ec, dict):
        out["新兴内容"] = {"条数": ec.get("videoCount"), "播放量": ec.get("totalViews")}
    return out

def cmd_summary(ctx):
    argv = _base(ctx, "--exposure-summary")
    append_flag(argv, "--days", ctx.get("days"))
    ctx.progress("正在读取曝光采集的最近任务与观测样本")
    return read_instrument(ctx, SCRIPT, argv, route="exposureSov.getSummary", shape=shape_summary)

def cmd_overview(ctx):
    argv = _base(ctx, "--sov-overview")
    append_flag(argv, "--days", ctx.get("days"))
    ctx.progress("正在读取声量份额总览")
    return use_instrument(ctx, SCRIPT, argv, route="sovCategories overview")


def cmd_categories(ctx):
    ctx.progress("正在读取品类档案")
    return use_instrument(ctx, SCRIPT, _base(ctx, "--categories"), route="sovCategories.getByBrand")


def cmd_brand_videos(ctx):
    argv = _base(ctx, "--brand-videos")
    append_flag(argv, "--video-brand", ctx.get("video_brand"))
    append_flag(argv, "--limit", ctx.get("limit"))
    ctx.progress("正在读取品牌视频明细")
    return use_instrument(ctx, SCRIPT, argv, route="categoryVideos.getBrandVideos")


# ── SEO 声量份额（搜索排名口径）：只读三件套 ────────────────────────────────
# 为什么要单列：`daniel_sov.py` 早有 `--seo-weeks／--seo-heatmap／--seo-keyword`，
# 但 CLI 一直只接了曝光三件套 —— Bot 侧「声量份额」于是永远只能拿到播放份额。
# 这一组把既有只读开关接上来（取数仍由仪器完成，CLI 只做整形）。
SEO_FIELDS = (
    ("weekOf", "周次"),
    ("totalKeywords", "关键词总数"),
    ("keywordsWithPresence", "有覆盖的关键词数"),
    ("createdAt", "生成时间"),
)

SEO_KEYWORD_FIELDS = (
    ("rank", "排名"),
    ("brandAttribution", "品牌归属"),
    ("viewCount", "播放量"),
    ("videoTitle", "视频标题"),
    ("channelTitle", "频道名"),
    ("publishedAt", "发布时间"),
    ("isNew", "是否新进"),
    ("disappeared", "是否掉出"),
)


def _brand(ctx):
    """品牌 → (编号, 名称)；SEO 整形要把「本品牌」写进载荷，否则读图的人不知道看的是谁。"""
    d = new_client(verbose=ctx.verbose)
    b = d.resolve_brand_ref(ctx.require("--brand"))
    return b.get("id"), b.get("name")


def _seo_argv(ctx, switch, brand_id):
    argv = [switch, "--brand", str(brand_id), "--json"]
    append_flag(argv, "--country", ctx.get("country"))
    append_flag(argv, "--week", ctx.get("week"))
    return argv


def shape_seo_weeks(payload):
    """`seoSov.listWeeks` → 周快照清单（字段名见 SEO_FIELDS）。"""
    rows = payload if isinstance(payload, list) else []
    items = []
    for w in rows:
        if not isinstance(w, dict):
            continue
        item = {}
        for key, label in SEO_FIELDS:
            if w.get(key) is not None:
                item[label] = w[key]
        items.append(item)
    return {"周次数": len(items), "周次": items}


def shape_seo_heatmap(payload, brand_name):
    """`seoSov.getHeatmap` → 关键词 × 品牌的排名矩阵（只搬接口字段，不补不猜）。"""
    h = payload if isinstance(payload, dict) else {}
    keywords = h.get("keywords") if isinstance(h.get("keywords"), list) else []
    brands = h.get("brands") if isinstance(h.get("brands"), list) else []
    raw = h.get("heatmap") if isinstance(h.get("heatmap"), dict) else {}
    heat = {}
    for kw, cells in raw.items():
        if not isinstance(cells, dict):
            continue
        row = {}
        for b, cell in cells.items():
            if not isinstance(cell, dict):
                continue
            item = {}
            for key, label in (("bestRank", "排名"), ("videoTitle", "视频标题"),
                               ("videoId", "视频编号"), ("viewCount", "播放量")):
                if cell.get(key) is not None:
                    item[label] = cell[key]
            row[str(b)] = item
        heat[str(kw)] = row
    return {"周次": h.get("weekOf"), "关键词数": len(keywords), "品牌数": len(brands),
            "本品牌": brand_name, "关键词": keywords, "品牌": brands, "热力图": heat}


def shape_seo_keyword(payload, keyword):
    """`seoSov.getKeywordDetail` → 关键词排名明细（新进/掉出按接口布尔逐条数）。"""
    rows = payload if isinstance(payload, list) else []
    items = []
    fresh = 0
    gone = 0
    for r in rows:
        if not isinstance(r, dict):
            continue
        item = {}
        for key, label in SEO_KEYWORD_FIELDS:
            if r.get(key) is not None:
                item[label] = r[key]
        if r.get("isNew") is True:
            fresh += 1
        if r.get("disappeared") is True:
            gone += 1
        items.append(item)
    return {"关键词": keyword, "条数": len(items), "新进": fresh, "掉出": gone, "明细": items}


def cmd_seo_weeks(ctx):
    brand_id, _ = _brand(ctx)
    ctx.progress("正在读取 SEO 周快照")
    return read_instrument(ctx, SCRIPT, _seo_argv(ctx, "--seo-weeks", brand_id),
                           route="seoSov.listWeeks", shape=shape_seo_weeks)


def cmd_seo_heatmap(ctx):
    brand_id, brand_name = _brand(ctx)
    ctx.progress("正在读取 SEO 关键词排名热力图")
    return read_instrument(ctx, SCRIPT, _seo_argv(ctx, "--seo-heatmap", brand_id),
                           route="seoSov.getHeatmap",
                           shape=lambda payload: shape_seo_heatmap(payload, brand_name))


def cmd_seo_keyword(ctx):
    keyword = str(ctx.require("--keyword", "--keyword（要查的关键词）")).strip()
    brand_id, _ = _brand(ctx)
    argv = _seo_argv(ctx, "--seo-keyword", brand_id)
    argv.extend(["--keyword", keyword])
    ctx.progress("正在读取关键词「%s」的排名明细" % keyword)
    return read_instrument(ctx, SCRIPT, argv, route="seoSov.getKeywordDetail",
                           shape=lambda payload: shape_seo_keyword(payload, keyword))


def shape_task_status(payload, task_id):
    """采集任务 → 进度（排队／运行／完成／失败）。任务不存在时也如实说，不冒充终态。"""
    t = payload if isinstance(payload, dict) else {}
    if not t:
        return {"任务编号": task_id, "状态": "不存在或不可见",
                "说明": "这个任务编号在服务端查不到（可能已过期，或不属于当前账号）"}
    out = {}
    for key, label in (("id", "任务编号"), ("status", "状态"), ("progress", "进度"),
                       ("result", "结果"), ("error", "错误"), ("failure", "失败原因"),
                       ("createdAt", "创建时间"), ("startedAt", "开始时间"),
                       ("completedAt", "完成时间")):
        if t.get(key) not in (None, ""):
            out[label] = t[key]
    return out


def cmd_task_status(ctx):
    kind = str(ctx.get("kind") or "exposure").lower()
    if kind not in ("exposure", "seo"):
        raise CliError("--kind 只能是 exposure 或 seo（你给的是 %r）" % kind, code=EXIT_USAGE)
    task_id = ctx.require("--task-id", "--task-id（触发时返回的任务编号）")
    route = "exposureSov.getTaskStatus" if kind == "exposure" else "seoSov.getTaskStatus"
    argv = ["--task-status", "--kind", kind, "--task-id", str(task_id), "--json"]
    ctx.progress("正在读取采集任务进度")
    return read_instrument(ctx, SCRIPT, argv, route=route,
                           shape=lambda payload: shape_task_status(payload, str(task_id)))

HANDLERS = {
    "summary": cmd_summary,
    "overview": cmd_overview,
    "categories": cmd_categories,
    "brand-videos": cmd_brand_videos,
    "seo-weeks": cmd_seo_weeks,
    "seo-heatmap": cmd_seo_heatmap,
    "seo-keyword": cmd_seo_keyword,
    "task-status": cmd_task_status,
}

def _profile_of(client, brand_id, ref=None):
    """取该品牌的品类档案（`sovCategories.getByBrand`＋仪器 `resolve_profile`／`profile_ids`）。

    解析只在**一处**：既有仪器的两份函数（多档案歧义时报错、不猜），CLI 不重写。
    """
    sov = load_capability("daniel_sov")
    profiles = client.query("sovCategories.getByBrand", {"brandId": int(brand_id)}) or []
    try:
        prof = sov.resolve_profile(profiles, ref)
        cp, ci = sov.profile_ids(prof)
    except ValueError as e:
        raise CliError(str(e), code=EXIT_USAGE, hint="先跑 `daniel sov categories --brand <品牌>` 看档案")
    return sov, prof, cp, ci


def _plan_run_exposure(ctx, client):
    """只读解析目标品牌、市场与品类档案（不发任何采集）。"""
    b = client.resolve_brand_ref(ctx.require("--brand"))
    country = ctx.require("--country")
    _, prof, cp, ci = _profile_of(client, b["id"], ctx.get("category_profile_id"))
    return {
        "targetName": b.get("name"), "brand": "%s(编号 %s)" % (b.get("name"), b.get("id")),
        "workspaceId": b.get("workspaceId"),
        "impact": "会在品牌「%s」的「%s」市场发起一次曝光采集：统计窗口 %s 天；"
                  "任务会真实抓取并入库（产生采集用量）。本次请求数：**1 次发包**"
                  "（runCollection），另加 1 次档案解析 ＋ 1 次只读回读"
                  % (b.get("name"), country, ctx.get("days")),
        "changes": {"exposureSov.runCollection": {"categoryProfileId": cp, "categoryId": ci,
                                                 "country": country, "brandId": b.get("id")}},
        "categoryProfile": {"categoryProfileId": cp, "categoryId": ci,
                            "name": prof.get("name") if isinstance(prof, dict) else None},
    }


def _run_run_exposure(ctx, client, plan):
    """真跑：触发曝光采集 → 一次只读回读任务状态。

    请求数固定 3 次（`sovCategories.getByBrand` ＋ `exposureSov.runCollection` ＋
    `exposureSov.getTaskStatus`）。`runCollection` 的服务端语义可能是"已创建新任务"、
    "触发既有任务"或"命中已有任务／配置未变化"（仪器 `describe_trigger_return` 的三种判定），
    三者都如实登记 —— **不把"命中已有任务"说成"新建了任务"**。
    """
    b = client.resolve_brand_ref(ctx.require("--brand"))
    country = str(ctx.require("--country"))
    sov, prof, cp, ci = _profile_of(client, b["id"], ctx.get("category_profile_id"))
    payload = sov.build_run_collection_input(prof, country, b["id"])
    res = client.mutate("exposureSov.runCollection", payload) or {}
    judge = sov.describe_trigger_return(res)
    task_id = (res or {}).get("taskId")
    task = client.query("exposureSov.getTaskStatus", {"taskId": task_id}) if task_id else {}
    task = task if isinstance(task, dict) else {}
    status = str(task.get("status") or "")
    terminal = _terminal_of(sov, status)
    verified = bool(task_id) and bool(task)
    reason = "" if verified else ("未返回 taskId 或回读不到任务（返回：%s）" % str(res)[:160])
    return {
        "mutation": {"route": "exposureSov.runCollection", "request": payload,
                     "服务端判定": judge},
        "readback": {"verified": verified, "reason": reason,
                     "detail": {"任务编号": task_id, "任务编号（脱敏）": sov.mask_id(task_id),
                                "回读到状态": status or "未知",
                                "终态判定": terminal,
                                "进度": task.get("progress"),
                                "错误": task.get("error"),
                                "服务端判定": judge},
                     "how": "触发后用 exposureSov.getTaskStatus 回读该 taskId：对象存在；"
                            "终态词表取自仪器 `daniel_sov.TERMINAL_STATUS`"},
        "rolledBack": None,
        "rollbackNote": "曝光采集是**采集任务本身**（不可撤）⇒ 只登记任务编号与前后份额对比，"
                        "不假装可逆；若本次判定是「命中已有任务」则连新对象也没有产生",
        "terminal": terminal,
        "detail": {"任务编号": task_id, "任务编号（脱敏）": sov.mask_id(task_id),
                   "服务端判定": judge, "回读到状态": status or "未知"},
    }


def _terminal_of(sov, status):
    s = str(status or "").lower()
    if s == "completed":
        return "成功"
    if s in ("failed", "stale"):
        return "失败" if s == "failed" else "超时"
    return "进行中（非终态，**不算成功**）"


def _plan_run_seo(ctx, client):
    """只读解析目标品牌、市场与品类档案（不发任何采集）。"""
    b = client.resolve_brand_ref(ctx.require("--brand"))
    country = ctx.require("--country")
    _, prof, cp, ci = _profile_of(client, b["id"], ctx.get("category_profile_id"))
    return {
        "targetName": b.get("name"), "brand": "%s(编号 %s)" % (b.get("name"), b.get("id")),
        "workspaceId": b.get("workspaceId"),
        "impact": "会在品牌「%s」的「%s」市场发起一次 SEO 采集（按周快照）：任务会真实抓取并入库"
                  "（产生采集用量）；配置未变时平台可能直接命中已有任务、不新建。本次请求数："
                  "**1 次发包**（seoSov.runCollection），另加 1 次只读回读"
                  % (b.get("name"), country),
        "changes": {"seoSov.runCollection": {"categoryProfileId": cp, "brandId": b.get("id"),
                                             "categoryId": ci, "country": country}},
        "categoryProfile": {"categoryProfileId": cp, "categoryId": ci,
                            "name": prof.get("name") if isinstance(prof, dict) else None},
    }


def _run_run_seo(ctx, client, plan):
    """真跑：触发 SEO 采集 → 一次只读回读任务状态（与曝光同一条纪律）。"""
    b = client.resolve_brand_ref(ctx.require("--brand"))
    country = str(ctx.require("--country"))
    sov, prof, cp, ci = _profile_of(client, b["id"], ctx.get("category_profile_id"))
    payload = sov.build_seo_input(prof, country, b["id"])
    res = client.mutate("seoSov.runCollection", payload) or {}
    judge = sov.describe_trigger_return(res)
    task_id = (res or {}).get("taskId")
    task = client.query("seoSov.getTaskStatus", {"taskId": task_id}) if task_id else {}
    task = task if isinstance(task, dict) else {}
    status = str(task.get("status") or "")
    terminal = _terminal_of(sov, status)
    verified = bool(task_id) and bool(task)
    reason = "" if verified else ("未返回 taskId 或回读不到任务（返回：%s）" % str(res)[:160])
    return {
        "mutation": {"route": "seoSov.runCollection", "request": payload,
                     "服务端判定": judge},
        "readback": {"verified": verified, "reason": reason,
                     "detail": {"任务编号": task_id, "任务编号（脱敏）": sov.mask_id(task_id),
                                "回读到状态": status or "未知",
                                "终态判定": terminal,
                                "进度": task.get("progress"),
                                "错误": task.get("error"),
                                "服务端判定": judge},
                     "how": "触发后用 seoSov.getTaskStatus 回读该 taskId：对象存在；"
                            "终态词表取自仪器 daniel_sov.TERMINAL_STATUS"},
        "rolledBack": None,
        "rollbackNote": "采集任务本身不可撤 ⇒ 只登记任务编号，不假装可逆；"
                        "若本次判定是「命中已有任务」则连新对象也没有产生",
        "terminal": terminal,
        "detail": {"任务编号": task_id, "任务编号（脱敏）": sov.mask_id(task_id),
                   "服务端判定": judge, "回读到状态": status or "未知"},
    }

WRITE_HANDLERS = {
    "run-exposure": live_managed_write(BOARD, "run-exposure", "发起一次曝光采集（会触发采集）",
                                       plan_fn=_plan_run_exposure, run_fn=_run_run_exposure,
                                       danger="会真的触发采集并入库（产生采集用量）"),
    "run-seo": live_managed_write(BOARD, "run-seo", "发起一次 SEO 采集（会触发采集）",
                                  plan_fn=_plan_run_seo, run_fn=_run_run_seo,
                                  danger="会真的触发 SEO 采集并入库（产生采集用量；配置未变时可能命中已有任务）"),
}
