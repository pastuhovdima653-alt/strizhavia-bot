#!/usr/bin/env python3
"""Загружает реальные цены (оценки агрегатора) в KV namespace PRICES воркера strizh-prices.

Использование: python3 seed_prices.py
Переменные окружения: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID,
KV_NAMESPACE_ID (по умолчанию 8a5f248bdef94100bf9c6e7999425605).
"""
import json, os, sys, urllib.request, urllib.parse, datetime

TOKEN = os.environ.get("CLOUDFLARE_API_TOKEN", "")
ACCOUNT = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
NS = os.environ.get("KV_NAMESPACE_ID", "8a5f248bdef94100bf9c6e7999425605")
DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "seed_prices.json")
API = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/storage/kv/namespaces/{NS}/values"

def put(key, value):
    url = f"{API}/{urllib.parse.quote(key, safe='')}"
    req = urllib.request.Request(url, data=json.dumps(value, ensure_ascii=False).encode(),
                                 method="PUT", headers={"Authorization": f"Bearer {TOKEN}",
                                                       "Content-Type": "application/json; charset=utf-8"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.status

def main():
    if not TOKEN or not ACCOUNT:
        sys.exit("Нужны CLOUDFLARE_API_TOKEN и CLOUDFLARE_ACCOUNT_ID")
    data = json.load(open(DATA, encoding="utf-8"))
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    n = 0
    for route in data["routes"]:
        o, d = route["origin"], route["destination"]
        for date, price in route["prices"].items():
            rec = {"origin": o, "destination": d, "date": date, "price": price,
                   "prev_price": None, "delta": None, "source": data.get("source", "flights_dates"),
                   "checked_at": now}
            put(f"price:{o}:{d}:{date}", rec)
            put(f"hist:{o}:{d}:{date}", [{"price": price, "checked_at": now}])
            n += 1
    put("routes", data["routes_list"])
    put("meta:updated", now)
    print(f"Записано цен: {n}; routes и meta:updated обновлены ({now})")

if __name__ == "__main__":
    main()
