// The nightly price refresh: every ticker a household holds gets today's price, on the server, so net worth is current even if nobody opened Wealth.
// Pure logic only; server/index.js does the fetching and saving.
const { isHoldingAssetClass, assetValue } = require("../lib/shared-logic");

const tickerOf = (asset) => String(asset?.symbol || "").trim().toUpperCase();
// Cash holdings and holdings with no ticker (a bank "balance adjustment", say) have nothing to quote.
const priceable = (asset) => isHoldingAssetClass(asset?.assetClass) && asset.holdingType !== "cash" && Boolean(tickerOf(asset));

function holdingSymbols(state) {
  return [...new Set((state?.goals?.netWorth?.assets || []).filter(priceable).map(tickerOf))];
}

// Writes the quotes into the state (changing it). A ticker with no quote keeps the price it had. Returns how many holdings were priced.
function applyQuotes(state, quotes, nowIso) {
  const netWorth = state?.goals?.netWorth;
  if (!netWorth) return 0;
  let priced = 0;
  for (const asset of netWorth.assets || []) {
    if (!priceable(asset)) continue;
    const price = Number(quotes.get(tickerOf(asset)));
    if (!(price > 0)) continue;
    asset.price = price;
    asset.value = assetValue(asset);
    asset.priceUpdatedAt = nowIso;
    netWorth.priceLastUpdated = netWorth.priceLastUpdated || {};
    netWorth.priceLastUpdated[asset.groupId || asset.id] = nowIso; // the card's "updated ... ago"
    priced += 1;
  }
  return priced;
}

module.exports = { holdingSymbols, applyQuotes };
