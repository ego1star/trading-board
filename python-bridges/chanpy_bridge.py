"""
Vespa314/chan.py (或 waditu/czsc) 开源缠论 Python 桥接模板
---------------------------------------------------------
TradingBoard 已内置毫秒级纯 TS 缠论插件。如果你希望在看盘前端里直接对比
GitHub 开源项目 `Vespa314/chan.py` 或 `waditu/czsc` 的高级算法（如多级别区间套、
严格线段特征序列、自定义形态学参数），可启动此轻量 HTTP 桥服务并在前端注册：

  pip install fastapi uvicorn czsc
  uvicorn chanpy_bridge:app --host 127.0.0.1 --port 8002

前端「策略插件 -> 导入策略 -> 外部 Python/HTTP 策略桥」填入：
  http://127.0.0.1:8002/analyze
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

app = FastAPI(title="TradingBoard Python Chanlun Bridge (CZSC / chan.py)")


class BarInput(BaseModel):
    timestamp: int
    open: float
    high: float
    low: float
    close: float
    volume: float


class AnalyzeRequest(BaseModel):
    market: str
    symbol: str
    interval: str
    params: dict[str, Any] = {}
    bars: list[BarInput]


@app.get("/health")
def health():
    return {"ok": True, "engine": "czsc-bridge"}


@app.post("/analyze")
def analyze(req: AnalyzeRequest):
    try:
        from czsc import CZSC, Freq, RawBar
    except ImportError as exc:
        raise HTTPException(
            status_code=501,
            detail="请先安装 czsc: pip install czsc（或按此返回格式替换为你本地的 Vespa314/chan.py）",
        ) from exc

    freq_4h = getattr(Freq, "F240", None) or getattr(Freq, "H4", None) or Freq.F60
    freq_map = {
        "1m": Freq.F1,
        "5m": Freq.F5,
        "15m": Freq.F15,
        "30m": Freq.F30,
        "1h": Freq.F60,
        "4h": freq_4h,
        "1d": Freq.D,
        "1w": Freq.W,
    }
    freq = freq_map.get(req.interval, Freq.F15)

    raw_bars = [
        RawBar(
            symbol=req.symbol,
            id=idx,
            dt=datetime.fromtimestamp(b.timestamp / 1000, tz=timezone.utc),
            freq=freq,
            open=b.open,
            high=b.high,
            low=b.low,
            close=b.close,
            vol=b.volume,
            amount=b.volume * b.close,
        )
        for idx, b in enumerate(req.bars)
    ]

    c = CZSC(raw_bars)
    bi_points: list[dict[str, Any]] = []
    for i, bi in enumerate(c.bi_list):
        if i == 0:
            bi_points.append(
                {
                    "timestamp": int(bi.fx_a.dt.timestamp() * 1000),
                    "price": float(bi.fx_a.fx),
                }
            )
        bi_points.append(
            {
                "timestamp": int(bi.fx_b.dt.timestamp() * 1000),
                "price": float(bi.fx_b.fx),
            }
        )

    lines = (
        [
            {
                "id": "czsc_bi_chain",
                "points": bi_points,
                "color": "#a855f7",
                "width": 1.8,
                "style": "solid",
            }
        ]
        if len(bi_points) >= 2
        else []
    )

    return {
        "lines": lines,
        "zones": [],
        "markers": [],
        "plots": [],
        "summary": {
            "引擎": "CZSC (Python)",
            "笔数": len(c.bi_list),
            "分型数": len(c.fx_list),
        },
    }
