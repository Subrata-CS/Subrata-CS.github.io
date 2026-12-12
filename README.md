# subrata-cs.github.io

Academic homepage of Subrata Pramanik, built on Julia Chae's site design
(al-folio theme, MIT license — see LICENSE-al-folio.txt).

## Deploy
Copy everything in this folder into the root of the `Subrata-CS/Subrata-CS.github.io`
repository (replace the old index.html), then commit and push.

## Files
- index.html                 the page
- assets/css/main.css        original theme (unchanged)
- assets/css/custom.css      small fixes for phones + brand colours of the icons
- assets/css/editor.css      edit-mode look (only loaded at /#admin)
- assets/js/site.js          fills links, publications and pictures from the data files
- assets/js/editor.js        the editor (only loaded at /#admin)
- assets/data/site.json      links + publication list
- assets/data/images.json    uploaded pictures for profile, logos, projects, teaching
- assets/uploads/            pictures you upload from the editor
- assets/img/                default pictures (logos, profile.jpg)
- 404.html                   page shown for a wrong link on the site
- robots.txt, sitemap.xml    help Google find and index the homepage

## Edit the site without code: https://subrata-cs.github.io/#admin
1. Make a GitHub token once:
   GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token
   - Repository access: Only select repositories → Subrata-CS/Subrata-CS.github.io
   - Repository permissions → Contents: Read and write
   - Copy the token (starts with github_pat_).
2. Open https://subrata-cs.github.io/#admin → paste the token → Connect
   (kept only in that browser; "Disconnect token" removes it).
3. Pictures: every picture (profile, TCS, IIITA, GMIT, Open, Teaching) has Upload / Delete.
4. "Publications & links":
   - Profile links: Email, Google Scholar, CV, ORCID, GitHub, LinkedIn.
     Leave a box empty = "to be added" (the icon stays, but is not clickable).
   - Publications: + Add publication, and for each one: paper title, authors
     (your name is bolded automatically), venue, year, status (only two: Accepted = green,
     Under review = amber; tick "Presented" for an accepted paper you presented), picture
     (Upload picture / Remove picture), Project page / Paper / Code links
     (empty = "to be added", not shown), ↑ Up / ↓ Down to reorder, Delete.
   - Changes show on the page at once. Press Done.
5. Press Save in the editor box. Everyone sees it in about 1–2 minutes.
   Discard = undo unsaved changes. Exit = leave edit mode.
Pictures up to 2400 px are kept at full quality (original file); larger ones are scaled down to 2400 px with high-quality resampling. Replaced or deleted
pictures are removed from the repository automatically.

## Google Scholar
The page says "please visit my Google Scholar." Its link is "to be added" in assets/data/site.json
(links.scholar). Put your Scholar URL there or in /#admin → Profile links, and the text and the icon
become links automatically.

## Editing by hand (optional)
Everything the editor changes is in assets/data/site.json and assets/data/images.json.
The value "to be added" means "no link yet".
