# Olkeri Maasai Crafts

An online shop for handmade Maasai crafts: beadwork, shukas, kikoi, sandals, fimbo and gifts. Customers browse, fill a cart and send their order on WhatsApp. The owner manages products, photos and stock from a password-protected admin page.

It runs on plain Node.js with no packages to install and no database.

![The shop's front page](docs/shop.png)

## Features

**For customers**

- A "Best of all" front page, with a tab for each category
- Colour choices for shukas and kikoi, each with its own photo
- Large photo view with the description, price and colours
- Prices in Kenyan shillings or US dollars
- A cart with delivery fees by area, sent as a ready-written WhatsApp message
- "Sold out" and "Only 3 left" labels, and a "Notify me" button for sold-out items

**For the owner**

- Add, edit, hide and delete products
- Upload photos, which are shrunk automatically
- Set quantities, record a sale with **Sold 1**, or mark a product or single colour as sold out
- Stock alerts when an item is sold out or down to 3 or fewer

## Getting started

You need [Node.js](https://nodejs.org) 18 or newer.

```sh
git clone https://github.com/bensonmogambi/Olkeri-Maasai.git
cd Olkeri-Maasai
node server.js
```

On Windows you can double-click `Start shop.bat` instead.

| Page | Address |
|---|---|
| Shop | http://localhost:3000 |
| Admin | http://localhost:3000/admin |

The first time you open the admin page, it asks you to create a password. This only works on the computer running the shop.

**Forgotten password?** Delete `data/admin.json` and open the admin page again to create a new one. Products are not affected.

## How it works

```
Customer ──> index.html ──> cart ──> WhatsApp message to the owner
                 ▲
                 │ products
             server.js <──> data/products.json and data/uploads/
                 ▲
                 │ changes
Owner ─────> admin.html
```

1. `server.js` serves both pages and a small JSON API.
2. The shop page loads the visible products from `/api/products`. If the server can't be reached, it uses the copy in `data/catalog.js`.
3. The cart is kept in the customer's browser.
4. At checkout, WhatsApp opens with the order already written. The customer presses send, and the owner confirms stock, delivery and payment in the chat.
5. Changes made in admin are saved to `data/products.json`. Open shop pages pick them up within about a minute.

Orders are not stored on the server and do not reduce stock by themselves. The owner clicks **Sold 1** after confirming a sale.

## Project files

| File | Purpose |
|---|---|
| `index.html` | The shop |
| `admin.html` | The admin page |
| `server.js` | Web server, API, login and photo uploads |
| `data/products.json` | All products, including hidden ones |
| `data/catalog.js` | Copy of the visible products, written by the server |
| `data/uploads/` | Product photos |
| `data/admin.json` | Scrambled (hashed) admin password, created on first use and never committed |
| `logos/` | Logo files for print and social media |
| `index (2).html` | The original design, not used by the shop |

## Settings

These are near the top of the script in `index.html`:

| Name | What it sets |
|---|---|
| `WHATSAPP` | Number that receives orders, with country code and no `+` |
| `RATE` | Shillings per US dollar |
| `zones` | Delivery areas and fees |

The server reads these environment variables:

| Variable | Default | What it sets |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on. Use `0.0.0.0` to accept visitors from other computers |
| `DATA_DIR` | `./data` | Where products, photos and the password are kept. |

## Putting it online

The shop needs a host that runs Node.js and **keeps files on disk between restarts**, because products and photos are saved as files.

1. Create the admin password on your own computer first, then copy `data/admin.json` to the host privately. The server refuses to create the first password over the internet.
2. Set `HOST=0.0.0.0`.
3. Use HTTPS, so the admin password is protected when you log in.
4. Back up the `data` folder regularly.

## Security

- The admin password is stored as a salted scrypt hash.
- Login sessions last 12 hours and use HttpOnly, SameSite cookies.
- Login is blocked for up to 15 minutes after 10 wrong passwords.
- Uploads are limited to 8 MB, and the file contents must be a JPG, PNG, WebP or GIF.
- Only listed files are served. The password file and `products.json` are never served.

## Photos

Products labelled "Example photo" use pictures from [Wikimedia Commons](https://commons.wikimedia.org), cropped or resized, until the shop's own photos replace them. The photographer, licence and source of each one are in its `credit` entry in `data/products.json`.

The front-page photo is [Traditional Maasai Jewelry. Triangle Curio Market, Nairobi, Kenya (3)](https://commons.wikimedia.org/wiki/File:Traditional_Maasai_Jewelry._Triangle_Curio_Market,_Nairobi,_Kenya_%283%29.jpg) by Laurakomanga, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0).
