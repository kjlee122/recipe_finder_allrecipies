YES CHEF! — STANDARDIZED GROCERY CATALOG UPDATE

Deploy all files in this folder together to the GitHub Pages publishing directory.
New grocery-catalog.json is the price reference used by script.js.

HOW IT WORKS
- Ingredient aliases are normalized to canonical grocery products before shopping requirements are aggregated.
- Package pricing distinguishes purchasable packs from products sold by weight.
- Unknown or incompatible quantities are flagged; incomplete estimates are not presented as complete savings.
- Perishable carryover rules remain conservative and are not food-safety guarantees.

LIMITATIONS
- Most prices are ILLUSTRATIVE reference assumptions, not verified Whole Foods prices.
- This is not a live retailer quote or a validated household savings estimate.
- No starting pantry inventory is known; the model assumes the household needs to buy the listed groceries.
- Some ingredient quantities from recipes remain ambiguous. The app flags these for review.
- Price changes and store location are not automatically updated.
- Ingredient conversions (e.g. one garlic clove in grams) are approximate.
- No live browser end-to-end test has been performed.
