# Python 开源策略桥接目录 (`python-bridges`)

TradingBoard 采用**前后端与策略计算解耦**的通用绘图协议（`lines / zones / markers / plots`）。
除了零依赖内置的 TS 缠论、SMC、本地 `.mjs` 插件和 Pine Script 导入器，任何 Python 开源量化框架（如 **Freqtrade `IStrategy`**、**`waditu/czsc`**、**`Vespa314/chan.py`**、**`smartmoneyconcepts`**）只需暴露一个 `POST /analyze` 接口，即可插拔到看盘前端实时叠加！

## 1. 接入任意 Freqtrade 开源策略（`.py`）

```bash
cd python-bridges
pip install -r requirements.txt

# Linux / macOS:
STRATEGY_FILE=/path/to/YourStrategy.py uvicorn freqtrade_bridge:app --host 127.0.0.1 --port 8001

# Windows PowerShell:
$env:STRATEGY_FILE="E:\my-strategies\YourStrategy.py"; uvicorn freqtrade_bridge:app --host 127.0.0.1 --port 8001
```

在前端点击 **「策略插件」 → 「导入策略」 → 「外部 Python/HTTP 策略桥」**，填入：
- 接口地址：`http://127.0.0.1:8001/analyze`

## 2. 接入开源 Python 缠论（`czsc` / `chan.py`）

```bash
pip install fastapi uvicorn czsc
uvicorn chanpy_bridge:app --host 127.0.0.1 --port 8002
```

在前端同样填入 `http://127.0.0.1:8002/analyze`，即可与内置缠论同屏叠加对比。

## 3. 标准 HTTP 桥接协议（自行对接任意语言）

- **请求** (`POST <your-url>`):
  ```json
  {
    "market": "crypto",
    "symbol": "BTC-USDT",
    "interval": "15m",
    "params": {},
    "bars": [
      { "timestamp": 1735200000000, "open": 95000, "high": 95300, "low": 94800, "close": 95200, "volume": 120.5 }
    ]
  }
  ```
- **响应** (`200 OK`):
  ```json
  {
    "lines": [
      { "id": "l1", "points": [{"timestamp": 1735200000000, "price": 95000}, {"timestamp": 1735203600000, "price": 96200}], "color": "#38bdf8", "width": 1.6, "style": "solid", "label": "BOS" }
    ],
    "zones": [
      { "id": "z1", "startTime": 1735200000000, "endTime": 1735207200000, "high": 96000, "low": 95200, "fillColor": "rgba(99,102,241,0.18)", "borderColor": "#818cf8", "label": "中枢#1" }
    ],
    "markers": [
      { "id": "m1", "timestamp": 1735200000000, "price": 94800, "text": "1B 一买", "position": "below", "color": "#089981" }
    ],
    "plots": [
      { "id": "p1", "name": "EMA20", "color": "#f59e0b", "points": [{"timestamp": 1735200000000, "value": 95100}] }
    ],
    "summary": { "信号数": 3 }
  }
  ```
