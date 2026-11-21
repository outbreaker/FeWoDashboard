function roundCents(value) {
  return Math.round(value * 100) / 100;
}

export function amountsFromBuildingShare(total, buildingShare) {
  if (!Number.isFinite(total) || total < 0 || !Number.isFinite(buildingShare) || buildingShare < 0 || buildingShare > 100) {
    return null;
  }
  const buildingPrice = roundCents(total * buildingShare / 100);
  return { buildingPrice, landPrice: roundCents(total - buildingPrice) };
}

export function allocationFromAmounts(buildingPrice, landPrice) {
  if (!Number.isFinite(buildingPrice) || buildingPrice < 0 || !Number.isFinite(landPrice) || landPrice < 0) {
    return null;
  }
  const purchasePrice = roundCents(buildingPrice + landPrice);
  const buildingShare = purchasePrice === 0 ? 80 : Math.round(buildingPrice / purchasePrice * 10000) / 100;
  return {
    purchasePrice,
    buildingPrice: roundCents(buildingPrice),
    landPrice: roundCents(landPrice),
    buildingShare,
    landShare: Math.round((100 - buildingShare) * 100) / 100,
  };
}

export function allocationFromBuildingAmount(total, buildingPrice) {
  if (!Number.isFinite(total) || total < 0 || !Number.isFinite(buildingPrice) || buildingPrice < 0) return null;
  const purchasePrice = roundCents(total);
  if (roundCents(buildingPrice) > purchasePrice) return null;
  return allocationFromAmounts(buildingPrice, roundCents(purchasePrice - buildingPrice));
}

export function allocationFromLandAmount(total, landPrice) {
  if (!Number.isFinite(total) || total < 0 || !Number.isFinite(landPrice) || landPrice < 0) return null;
  const purchasePrice = roundCents(total);
  if (roundCents(landPrice) > purchasePrice) return null;
  return allocationFromAmounts(roundCents(purchasePrice - landPrice), landPrice);
}
