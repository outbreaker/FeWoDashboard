export function amountsFromBuildingShare(total: number, buildingShare: number): { buildingPrice: number; landPrice: number } | null;
export function allocationFromAmounts(buildingPrice: number, landPrice: number): { purchasePrice: number; buildingPrice: number; landPrice: number; buildingShare: number; landShare: number } | null;
export function allocationFromBuildingAmount(total: number, buildingPrice: number): { purchasePrice: number; buildingPrice: number; landPrice: number; buildingShare: number; landShare: number } | null;
export function allocationFromLandAmount(total: number, landPrice: number): { purchasePrice: number; buildingPrice: number; landPrice: number; buildingShare: number; landShare: number } | null;
