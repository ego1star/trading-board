"""
Freqtrade 开源策略看盘桥接服务 (HTTP Strategy Bridge)
---------------------------------------------------
无需启动完整 Freqtrade 交易机器人，直接加载社区开源的 Freqtrade IStrategy (.py) 文件，
执行 populate_indicators -> populate_entry_trend -> populate_exit_trend，
将 enter_long / exit_long / enter_short / exit_short 渲染为 TradingBoard 图表买卖信号。

启动方式：
  pip install -r requirements.txt
  STRATEGY_FILE=./MyFreqtradeStrategy.py uvicorn freqtrade_bridge:app --host 127.0.0.1 --port 8001

然后在 TradingBoard 前端「策略插件 -> 导入策略 -> 外部 Python/HTTP 策略桥」填入：
  http://127.0.0.1:8001/analyze
"""

from __future__ import annotations

import importlib.util
import inspect
import os
from typing import Any

import pandas as pd
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

app = FastAPI(title="TradingBoard Freqtrade Strategy Bridge")


class BarInput(BaseModel):
    timestamp: int
    open: float
    high: float
    low: float
    close: float
    volume: float


class AnalyzeRequest(BaseModel):
    strategyId: str | None = None
    market: str
    symbol: str
    interval: str
    params: dict[str, Any] = {}
    bars: list[BarInput]


class _MinimalIStrategyFallback:
    """当环境未安装完整 freqtrade 包时，提供兼容基类给轻量纯 Pandas 策略使用。"""

    timeframe = "15m"


def load_strategy_instance(file_path: str):
    if not file_path or not os.path.exists(file_path):
        return None
    spec = importlib.util.spec_from_file_location("user_ft_strategy", file_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load strategy file: {file_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    for _, obj in inspect.getmembers(mod, inspect.isclass):
        if (
            hasattr(obj, "populate_indicators")
            and hasattr(obj, "populate_entry_trend")
            and obj.__module__ == mod.__name__
        ):
            try:
                return obj(config={})
            except TypeError:
                return obj()
    raise RuntimeError("No Freqtrade-compatible IStrategy class found in file")


_STRATEGY_FILE = os.getenv("STRATEGY_FILE", "")
_STRATEGY = load_strategy_instance(_STRATEGY_FILE) if _STRATEGY_FILE else None


def _run_default_demo(df: pd.DataFrame) -> pd.DataFrame:
    """未指定 STRATEGY_FILE 时的内置演示逻辑（双均线交叉），方便先验证桥接连通。"""
    df["ema_fast"] = df["close"].ewm(span=9, adjust=False).mean()
    df["ema_slow"] = df["close"].ewm(span=21, adjust=False).mean()
    df["enter_long"] = (
        (df["ema_fast"] > df["ema_slow"])
        & (df["ema_fast"].shift(1) <= df["ema_slow"].shift(1))
    ).astype(int)
    df["exit_long"] = (
        (df["ema_fast"] < df["ema_slow"])
        & (df["ema_fast"].shift(1) >= df["ema_slow"].shift(1))
    ).astype(int)
    return df


@app.get("/health")
def health():
    return {
        "ok": True,
        "strategy": type(_STRATEGY).__name__ if _STRATEGY else "DemoEmaCross",
    }


@app.post("/analyze")
def analyze(req: AnalyzeRequest):
    if len(req.bars) < 5:
        return {"lines": [], "zones": [], "markers": [], "plots": []}

    df = pd.DataFrame([b.model_dump() for b in req.bars])
    df["date"] = pd.to_datetime(df["timestamp"], unit="ms", utc=True)
    metadata = {"pair": req.symbol, "timeframe": req.interval}

    try:
        if _STRATEGY is not None:
            df = _STRATEGY.populate_indicators(df, metadata)
            df = _STRATEGY.populate_entry_trend(df, metadata)
            if hasattr(_STRATEGY, "populate_exit_trend"):
                df = _STRATEGY.populate_exit_trend(df, metadata)
        else:
            df = _run_default_demo(df)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Strategy execution failed: {exc}")

    markers: list[dict[str, Any]] = []
    plots: list[dict[str, Any]] = []

    signal_specs = [
        ("enter_long", "LONG", "below", "#089981"),
        ("exit_long", "EXIT L", "above", "#f59e0b"),
        ("enter_short", "SHORT", "above", "#f23645"),
        ("exit_short", "EXIT S", "below", "#38bdf8"),
    ]

    for col, label, position, color in signal_specs:
        if col not in df.columns:
            continue
        triggered = df[df[col] == 1]
        for _, row in triggered.iterrows():
            markers.append(
                {
                    "id": f"ft_{col}_{int(row['timestamp'])}",
                    "timestamp": int(row["timestamp"]),
                    "price": float(row["low"] if position == "below" else row["high"]),
                    "text": label,
                    "position": position,
                    "color": color,
                    "textColor": "#ffffff",
                    "shape": "tag",
                }
            )

    # 自动绘制策略产出且量纲在价格范围内的前 3 条均线/通道列（例如 ema_fast, sma_20）
    price_min, price_max = float(df["low"].min()), float(df["high"].max())
    palette = ["#38bdf8", "#f59e0b", "#a855f7"]
    reserved = {
        "timestamp",
        "date",
        "open",
        "high",
        "low",
        "close",
        "volume",
        "enter_long",
        "exit_long",
        "enter_short",
        "exit_short",
        "enter_tag",
        "exit_tag",
    }

    for col in df.columns:
        if col in reserved or len(plots) >= 3:
            continue
        if not pd.api.types.is_numeric_dtype(df[col]):
            continue
        s = df[col].dropna()
        if s.empty:
            continue
        if float(s.min()) >= price_min * 0.5 and float(s.max()) <= price_max * 1.5:
            plots.append(
                {
                    "id": f"ft_plot_{col}",
                    "name": col,
                    "color": palette[len(plots) % len(palette)],
                    "width": 1.4,
                    "style": "solid",
                    "points": [
                        {
                            "timestamp": int(ts),
                            "value": None if pd.isna(v) else float(v),
                        }
                        for ts, v in zip(df["timestamp"], df[col])
                    ],
                }
            )

    return {
        "lines": [],
        "zones": [],
        "markers": markers[-60:],
        "plots": plots,
        "summary": {
            "策略类": type(_STRATEGY).__name__ if _STRATEGY else "DemoEmaCross",
            "信号数": len(markers),
            "曲线数": len(plots),
        },
    }
