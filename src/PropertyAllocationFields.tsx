import { useRef, useState } from 'react';
import { Property } from './api';
import { formatCurrencyInput, formatDecimalInput, parseCurrencyInput, parseDecimalInput } from './currency';
import CurrencyInput from './CurrencyInput';
import DecimalInput from './DecimalInput';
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
  const [buildingShare, setBuildingShare] = useState(formatDecimalInput(buildingShareValue));
  const [landShare, setLandShare] = useState(formatDecimalInput(100 - buildingShareValue));
  const [purchasePriceEntered, setPurchasePriceEntered] = useState(property !== null);
  const changedField = useRef('');
  const purchasePriceAmount = parseCurrencyInput(purchasePrice);

  const updatePercentages = (building: number, land: number) => {
    const allocation = allocationFromAmounts(building, land);
    if (!allocation) return;
    setBuildingShare(formatDecimalInput(allocation.buildingShare));
    setLandShare(formatDecimalInput(allocation.landShare));
  };

  const updateAmountsFromBuildingShare = (total: number | null, share: number) => {
    if (total === null) return;
    const amounts = amountsFromBuildingShare(total, share);
    if (!amounts) return;
    setBuildingPrice(formatCurrencyInput(amounts.buildingPrice));
    setLandPrice(formatCurrencyInput(amounts.landPrice));
  };

  const changePurchasePrice = (value: string) => {
    setPurchasePriceEntered(true);
    const total = parseCurrencyInput(value);
    const share = parseDecimalInput(buildingShare) ?? Number.NaN;
    if (total !== null && Number.isFinite(share) && share >= 0 && share <= 100) {
      updateAmountsFromBuildingShare(total, share);
    }
  };

  const changeBuildingShare = (value: string) => {
    const share = parseDecimalInput(value) ?? Number.NaN;
    if (value !== '' && Number.isFinite(share) && share >= 0 && share <= 100) {
      setLandShare(formatDecimalInput(100 - share));
      updateAmountsFromBuildingShare(parseCurrencyInput(purchasePrice), share);
    }
  };

  const changeLandShare = (value: string) => {
    const share = parseDecimalInput(value) ?? Number.NaN;
    if (value !== '' && Number.isFinite(share) && share >= 0 && share <= 100) {
      setBuildingShare(formatDecimalInput(100 - share));
      updateAmountsFromBuildingShare(parseCurrencyInput(purchasePrice), 100 - share);
    }
  };

  const changeBuildingPrice = (value: string) => {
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

  const calculateOnBlur = (field: string, calculate: (value: string) => void) => (event: React.FocusEvent<HTMLInputElement>) => {
    if (changedField.current === field && event.currentTarget.validity.valid) {
      calculate(event.currentTarget.value);
    }
    changedField.current = '';
  };

  return <>
    <div className="form-row">
      <label>Kaufpreis Immobilie (€)<CurrencyInput name="purchase_price" min="0" value={purchasePrice} onValueChange={setPurchasePrice} onChange={() => { changedField.current = 'purchase'; }} onBlur={calculateOnBlur('purchase', changePurchasePrice)} required /></label>
      <label>Kaufdatum<input name="purchase_date" type="date" defaultValue={property?.purchase_date ?? ''} /></label>
    </div>
    <div className="form-row">
      <label>Gebäudewert (€)<CurrencyInput name="building_price" min="0" max={purchasePriceEntered ? purchasePriceAmount ?? undefined : undefined} value={buildingPrice} onValueChange={setBuildingPrice} onChange={() => { changedField.current = 'building'; }} onBlur={calculateOnBlur('building', changeBuildingPrice)} /></label>
      <label>Grund &amp; Boden (€)<CurrencyInput name="land_price" min="0" max={purchasePriceEntered ? purchasePriceAmount ?? undefined : undefined} value={landPrice} onValueChange={setLandPrice} onChange={() => { changedField.current = 'land'; }} onBlur={calculateOnBlur('land', changeLandPrice)} /></label>
    </div>
    <div className="form-row">
      <label>Gebäudeanteil (%)<DecimalInput name="building_share" min="0" max="100" value={buildingShare} onValueChange={setBuildingShare} onChange={() => { changedField.current = 'buildingShare'; }} onBlur={calculateOnBlur('buildingShare', changeBuildingShare)} /></label>
      <label>Grund &amp; Boden (%)<DecimalInput name="land_share" min="0" max="100" value={landShare} onValueChange={setLandShare} onChange={() => { changedField.current = 'landShare'; }} onBlur={calculateOnBlur('landShare', changeLandShare)} /></label>
    </div>
    <div className="form-row">
      <label>Inventar-Kaufpreis (€)<CurrencyInput name="inventory_price" min="0" value={inventoryPrice} onValueChange={setInventoryPrice} /></label>
      <label>Wohnfläche (m²)<DecimalInput name="living_area" min="0.01" defaultValue={property?.living_area ?? ''} /></label>
    </div>
  </>;
}
