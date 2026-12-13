# AliExpress IL Post Tracker

A local Chrome extension that shows which AliExpress product belongs to each delivery message from Israel Post or HFD.

## What it does

- Scans AliExpress orders from the last two months.
- Reads relevant delivery messages from Google Messages for Web.
- Matches packages and products by tracking number.
- Shows each package once, with its latest delivery status.
- Displays the product image and opens the product page in a new tab when clicked.
- Keeps all extracted data in Chrome on your computer.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the repository folder.
5. Make sure you are signed in to AliExpress and have paired [Google Messages for Web](https://messages.google.com/web/).

## Use

1. Click the extension icon to open the dashboard.
2. Click **Sync now**.
3. Keep the AliExpress and Google Messages tabs signed in while the sync runs.

The first sync can take a few minutes because the extension needs to open tracking pages for orders that do not have saved tracking information. Later syncs only check orders that are still missing it.

## Privacy

Everything runs locally in Chrome. The extension does not send data to a server, send messages, confirm package delivery, or open links from SMS messages.

It stores product details and the delivery information needed for matching, such as tracking numbers, status, pickup location, shelf number, and pickup code. It does not store full SMS conversations.

## Current support

- AliExpress orders from the last two months
- Israel Post messages from `Israel_Post`
- HFD messages from `052-999-7777`
- Chrome with Google Messages for Web

This is an independent project and is not affiliated with AliExpress, Israel Post, HFD, or Google. Changes to their websites may require an extension update.

## Test

```bash
node tests/core.test.js
```
