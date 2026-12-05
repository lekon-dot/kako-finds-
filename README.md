# Murphy Finds – catalogue browser

A fast, searchable version of the "Da Murphy finds sheet" catalogue (3,106 items, 17 categories).
Browse with photos, jump to a category in one click, and copy links ready to paste anywhere.

No build step, no dependencies – it is plain HTML, CSS and JavaScript.

## Using it

- **Categories:** click one in the left list (a scrolling strip along the top on phones). Counts update with your search and filters. Keys `0`–`9` jump to a category, `/` focuses search, `P` opens your picks.
- **Search, sort, price range, hide sold out** are along the top.
- **Copy one link:** the *Copy link* button on any item. *Open* goes to the shop page.
- **Copy many links:** press **+** on the items you want, open **My picks**, choose a format and press *Copy picked links*. Or use **Copy shown links** to grab everything currently on screen (for example, all hoodies under £20).
- **Formats:** links only · name – link · name – price – link · Markdown list · CSV rows. There is also *Download CSV* for picks.
- Your picks are saved in your browser, so they are still there next time.
- Every category has its own address, e.g. `…/#hoodies`, so you can bookmark it.

## Put it on GitHub (with a free website)

**Option A – in the browser (no tools needed)**

1. On github.com press **New repository**, name it e.g. `murphy-finds`, keep it **Public**, press *Create*.
2. On the empty repo page choose **uploading an existing file**, then drag in *everything inside this folder* (`index.html`, `style.css`, `app.js`, `README.md`, `.nojekyll`, and the `data`, `sprites` and `scripts` folders). Press **Commit changes**.
   (GitHub accepts up to 100 files per upload – this project is about 45.)
3. Go to **Settings → Pages**, set *Source* to **Deploy from a branch**, branch **main**, folder **/ (root)**, and Save.
4. After a minute your site is live at `https://YOUR-USERNAME.github.io/murphy-finds/`.

**Option B – command line**

```bash
cd murphy-finds
git init -b main
git add .
git commit -m "Murphy Finds catalogue browser"
git remote add origin https://github.com/YOUR-USERNAME/murphy-finds.git
git push -u origin main
```
Then enable Pages as in step 3 above.

You can also just double-click `index.html` to run it locally; it works without a server.

## Updating when the sheet changes

The sheet says it is updated daily. Export it again as a PDF (Google Sheets → File → Download → PDF, same layout), then:

```bash
pip install pypdf pillow        # plus poppler-utils for pdftotext
python3 scripts/build_catalogue.py path/to/new-catalogue.pdf
```

That regenerates `data/` and `sprites/`. Commit and push, and the site updates.

## What is in the folder

| Path | What it is |
| --- | --- |
| `index.html`, `style.css`, `app.js` | The app |
| `data/items.js` | All items (name, price, category, link) – what the app loads |
| `data/items.csv`, `data/items.json` | The same data for opening in Excel / Sheets or reusing elsewhere |
| `sprites/` | Product photos packed into 32 image sheets (100 per sheet) so the repo stays small |
| `scripts/build_catalogue.py` | Rebuilds `data/` and `sprites/` from the PDF |

## Notes

- Item links are the ones in the original sheet (mostly its click-tracker links, plus some Yupoo albums). Nothing is changed.
- About 40 items have no photo and a handful are marked sold out in the source; they are labelled in the app.
- The PDF export contains 3,106 rows, a little fewer than the counts printed in the sheet's own category headers, so a few items in the live sheet may not be in the PDF.
