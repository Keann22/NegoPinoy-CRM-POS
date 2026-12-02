# NegoPinoy PDD Order Sync (Chrome Extension)

Passively captures **Pinduoduo Order #s**, **split China tracking numbers**, and **merged PH J&T waybills** while you browse Pinduoduo normally in Chrome, and syncs them to NegoPinoy CRM (`POST /api/inventory/pdd/extension-sync`) with **zero automated clicks** on Pinduoduo.

## Setup (1 Minute)

1. Open Chrome and go to `chrome://extensions`.
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this folder:
   `extensions/pdd-sync`
4. Make sure you have a NegoPinoy CRM tab open and logged in as **Owner/Admin** (e.g. `http://localhost:9002` or your Vercel URL).
5. Click the **NegoPinoy PDD Sync** extension icon, enter your CRM URL, and click **Test** — it should say `Connected as <Your Name>`.

## How to Use

1. Open `https://mobile.yangkeduo.com/orders.html` in your normal Chrome browser and scroll down through your **To Receive (`待收货`)** orders.
2. Open the extension popup to check:
   - **Captured Orders** (Order #s, China tracking #s, PH J&T waybills)
   - **PDD JSON Field Inspector** (shows which endpoints fired and whether `order_list_v4` included tracking numbers or if clicking *Track* is needed)
3. With **Auto-sync** checked, matched `china_import` POs in the CRM update automatically within ~2.5 seconds.
