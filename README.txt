YES CHEF! - CLASS DEMO BUILD (DECEMBER 2026)

OVERVIEW
This application allows users to create an optimized meal plan in terms of reducing ingredient waste and overall costs.
The database used to find the recipes is TastyR which is properly credited within the application and creative commons.

DEPLOY TO GITHUB PAGES
1. Extract all files from this ZIP.
2. Upload ALL 8 files to the folder GitHub Pages publishes from.
3. Keep the filenames unchanged (index.html, script.js, style.css,
   ui.js, account.js, ingredients.js, recipes.json, grocery-prices.json).
4. Commit the changes and wait for GitHub Pages to deploy.
5. Refresh the deployed site; the HTML uses updated cache-busting references.

WHAT'S NEW
- Account button in upper-right header, not the main navigation.
- Free 2 weeks; Plus 3 weeks; Premium 4 weeks. Demo subscription
  selection only: no real payments or entitlement verification.
- Grocery planning carries measured quantities between eligible weeks.
  Approximate storage windows restrict carryover of perishable foods.
- Insights estimates modeled grocery cost, potential avoided repeat
  purchases vs shopping separately each week, weekly savings and
  archived-plan savings totals per demo profile.
- Print button for the grocery list.
- Favorites are unlimited for all tiers: tiers now differ by planning
  horizon, not recipe limits.

IMPORTANT LIMITATIONS
- 232 grocery price entries are in grocery-prices.json, but almost all
  are ILLUSTRATIVE assumptions rather than verified Whole Foods prices.
  This is not a live retail price feed and cannot establish actual savings.
- Prices do not include taxes, discounts, substitutions or store variation.
- Some recipe ingredient quantities cannot be parsed. Those are listed
  separately and excluded from monetary totals.
- Storage life is a conservative planning heuristic, NOT food safety advice.
  Check actual food freshness, dates, packaging and storage conditions.
- Diet filters are best-effort text screening, not allergy certification.
- Accounts use localStorage and are for demo use only. Not secure sign-in.
- Existing saved plans may contain only 2 weeks; generate a new plan
  after changing to Plus/Premium to populate the additional weeks.
- The JavaScript passed syntax checks, but this build has not been
  verified in a live browser in this environment.

FUTURE DIRECTION
A retailer integration could provide real prices, store pickup and
sponsored placements with clear disclosure. This is not implemented.

PLANNING-HORIZON SAVINGS PREVIEW (December 2026)
- Each generation prepares a four-week sequence, but the calendar and shopping list show only the weeks allowed by the selected demo tier (Free 2, Plus 3, Premium 4).
- Under Insights, Free sees modeled Plus and Premium savings previews; Plus sees Premium; Premium sees no upgrade preview.
- Projections use the generated recipes, modeled prices, and carryover inventory. They are not guaranteed savings or evidence that more weeks automatically improve weekly savings.
- Demo-tier restrictions are client-side presentation controls, not secure subscription enforcement. Real billing and authorization would need a backend.
