import { useState } from 'react';
import { Property } from './api';
import { formatCurrencyInput, parseCurrencyInput } from './currency';
import CurrencyInput from './CurrencyInput';
import { allocationFromAmounts, allocationFromBuildingAmount, allocationFromLandAmount, amountsFromBuildingShare } from './propertyAllocation.js';

export default function PropertyAllocationFields({ property }: { property: Property | null }) {
  const purchasePriceValue = Number(property?.purchase_price ?? 0);
  const buildingShareValue = Number(property?.building_share ?? 80);
  const initialAmounts = amountsFromBuildingShare(purchasePriceValue, buildingShareValue);
  const initialBuildingPrice = property?.building_price == null
    ? initialAmounts?.buildingPrice ?? 0
    : Number(property.building_price);
  const initialLandPrice = Math.round((purchasePriceValue - initialBuildingPrice) * 100) / 100;
  const [purchasePrice, setPurchasePrice] = useState(formatCurrencyInput(purchasePriceValue));
  const [inventoryPrice, setInventoryPrice] = useState(formatCurrencyInput(property?.inventory_price ?? 0));
  const [buildingPrice, setBuildingPrice] = useState(formatCurrencyInput(initialBuildingPrice));
  const [landPrice, setLandPrice] = useState(formatCurrencyInput(initialLandPrice));
  const [buildingShare, setBuildingShare] = useState(String(buildingShareValue));
  const [landShare, setLandShare] = useState(String(100 - buildingShareValue));
  const [purchasePriceEntered, setPurchasePriceEntered] = useState(property !== null);
  const purchasePriceAmount = parseCurrencyInput(purchasePrice);

  const updatePercentages = (building: number, land: number) => {
    const allocation = allocationFromAmounts(building, land);
    if (!allocation) return;
    setBuildingShare(allocation.buildingShare.toFixed(2));
    setLandShare(allocation.landShare.toFixed(2));
  };

  const updateAmountsFromBuildingShare = (total: number | null, share: number) => {
    if (total === null) return;
    const amounts = amountsFromBuildingShare(total, share);
    if (!amounts) return;
    setBuildingPrice(formatCurrencyInput(amounts.buildingPrice));
    setLandPrice(formatCurrencyInput(amounts.landPrice));
  };

  const changePurchasePrice = (value: string) => {
    setPurchasePrice(value);
    setPurchasePriceEntered(true);
    const total = parseCurrencyInput(value);
    const share = Number(buildingShare);
    if (total !== null && Number.isFinite(share) && share >= 0 && share <= 100) {
      updateAmountsFromBuildingShare(total, share);
    }
  };

  const changeBuildingShare = (value: string) => {
    setBuildingShare(value);
    const share = Number(value);
    if (value !== '' && Number.isFinite(share) && share >= 0 && share <= 100) {
      setLandShare((100 - share).toFixed(2));
      updateAmountsFromBuildingShare(parseCurrencyInput(purchasePrice), share);
    }
  };

  const changeLandShare = (value: string) => {
    setLandShare(value);
    const share = Number(value);
    if (value !== '' && Number.isFinite(share) && share >= 0 && share <= 100) {
      setBuildingShare((100 - share).toFixed(2));
      updateAmountsFromBuildingShare(parseCurrencyInput(purchasePrice), 100 - share);
    }
  };

  const changeBuildingPrice = (value: string) => {
    setBuildingPrice(value);
    const building = parseCurrencyInput(value);
    const land = parseCurrencyInput(landPrice);
    if (building !== null && land !== null) {
      const currentTotal = parseCurrencyInput(purchasePrice);
      const allocation = purchasePriceEntered && currentTotal !== null
        ? allocationFromBuildingAmount(currentTotal, building)
        : allocationFromAmounts(building, land);
      if (!allocation) return;
      setPurchasePrice(formatCurrencyInput(allocation.purchasePrice));
      setBuildingPrice(formatCurrencyInput(allocation.buildingPrice));
      setLandPrice(formatCurrencyInput(allocation.landPrice));
      updatePercentages(allocation.buildingPrice, allocation.landPrice);
    }
  };

  const changeLandPrice = (value: string) => {
    setLandPrice(value);
    const building = parseCurrencyInput(buildingPrice);
    const land = parseCurrencyInput(value);
    if (building !== null && land !== null) {
      const currentTotal = parseCurrencyInput(purchasePrice);
      const allocation = purchasePriceEntered && currentTotal !== null
        ? allocationFromLandAmount(currentTotal, land)
        : allocationFromAmounts(building, land);
      if (!allocation) return;
      setPurchasePrice(formatCurrencyInput(allocation.purchasePrice));
      setBuildingPrice(formatCurrencyInput(allocation.buildingPrice));
      setLandPrice(formatCurrencyInput(allocation.landPrice));
      updatePercentages(allocation.buildingPrice, allocation.landPrice);
    }
  };

  return <>
    <div className="form-row">
      <label>Kaufpreis Immobilie (€)<CurrencyInput name="purchase_price" min="0" value={purchasePrice} onValueChange={changePurchasePrice} required /></label>
      <label>Kaufdatum<input name="purchase_date" type="date" defaultValue={property?.purchase_date ?? ''} /></label>
    </div>
    <div className="form-row">
      <label>Gebäudewert (€)<CurrencyInput name="building_price" min="0" max={purchasePriceAmount ?? undefined} value={buildingPrice} onValueChange={changeBuildingPrice} /></label>
      <label>Grund &amp; Boden (€)<CurrencyInput name="land_price" min="0" max={purchasePriceAmount ?? undefined} value={landPrice} onValueChange={changeLandPrice} /></label>
    </div>
    <div className="form-row">
      <label>Gebäudeanteil (%)<input name="building_share" type="number" min="0" max="100" step="0.01" value={buildingShare} onChange={(event) => changeBuildingShare(event.target.value)} /></label>
      <label>Grund &amp; Boden (%)<input name="land_share" type="number" min="0" max="100" step="0.01" value={landShare} onChange={(event) => changeLandShare(event.target.value)} /></label>
    </div>
    <div className="form-row">
      <label>Inventar-Kaufpreis (€)<CurrencyInput name="inventory_price" min="0" value={inventoryPrice} onValueChange={setInventoryPrice} /></label>
      <label>Wohnfläche (m²)<input name="living_area" type="number" min="0.1" step="0.1" defaultValue={property?.living_area ?? ''} /></label>
    </div>
  </>;
}
