import { InputHTMLAttributes, useEffect, useRef, useState } from 'react';
import { formatDecimalInput, formatStoredDecimalInput, parseDecimalInput } from './currency';

interface DecimalInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'name' | 'defaultValue' | 'value'> {
  name: string;
  defaultValue?: string | number | null;
  value?: string;
  decimals?: number;
  onValueChange?: (value: string) => void;
}

// Deutsches Dezimalfeld: type=number liest "1,2" je nach Browser als 12,
// deshalb Textfeld mit Komma-Parsing und verstecktem Punkt-Wert fürs Formular.
export default function DecimalInput({ name, defaultValue, value: controlledValue, onValueChange, decimals = 2, min, max, step, ...props }: DecimalInputProps) {
  const [internalValue, setInternalValue] = useState(defaultValue === undefined || defaultValue === null || defaultValue === '' ? '' : formatStoredDecimalInput(defaultValue, decimals));
  const value = controlledValue ?? internalValue;
  const parsedValue = parseDecimalInput(value, decimals);
  const inputRef = useRef<HTMLInputElement>(null);

  const validate = (input: HTMLInputElement, rawValue: string, amount: number | null) => {
    const minimum = min === undefined ? null : Number(min);
    const maximum = max === undefined ? null : Number(max);
    input.setCustomValidity(
      rawValue.trim() !== '' && amount === null ? `Bitte eine Zahl im deutschen Format eingeben (z. B. 1,2${decimals > 1 ? '3' : ''}).`
        : amount !== null && minimum !== null && amount < minimum ? `Der Wert muss mindestens ${formatDecimalInput(minimum, decimals)} betragen.`
          : amount !== null && maximum !== null && amount > maximum ? `Der Wert darf höchstens ${formatDecimalInput(maximum, decimals)} betragen.`
            : '',
    );
  };

  useEffect(() => {
    if (inputRef.current) validate(inputRef.current, value, parsedValue);
  });

  return <>
    <input
      {...props}
      ref={inputRef}
      type="text"
      inputMode="decimal"
      value={value}
      min={undefined}
      max={undefined}
      step={undefined}
      onChange={(event) => {
        if (controlledValue === undefined) setInternalValue(event.target.value);
        onValueChange?.(event.target.value);
        validate(event.currentTarget, event.target.value, parseDecimalInput(event.target.value, decimals));
        props.onChange?.(event);
      }}
      onBlur={(event) => {
        validate(event.currentTarget, event.target.value, parseDecimalInput(event.target.value, decimals));
        if (parseDecimalInput(event.target.value, decimals) !== null) {
          const formattedValue = formatDecimalInput(event.target.value, decimals);
          if (controlledValue === undefined) setInternalValue(formattedValue);
          onValueChange?.(formattedValue);
        }
        props.onBlur?.(event);
      }}
    />
    <input type="hidden" name={name} value={parsedValue === null ? '' : parsedValue.toFixed(decimals)} />
  </>;
}
