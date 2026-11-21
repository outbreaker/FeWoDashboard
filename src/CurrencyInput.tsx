import { InputHTMLAttributes, useEffect, useRef, useState } from 'react';
import { formatCurrencyInput, parseCurrencyInput } from './currency';

interface CurrencyInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'name' | 'defaultValue' | 'value'> {
  name: string;
  defaultValue?: string | number | null;
  value?: string;
  onValueChange?: (value: string) => void;
}

export default function CurrencyInput({ name, defaultValue, value: controlledValue, onValueChange, min, max, step = '0.01', ...props }: CurrencyInputProps) {
  const [internalValue, setInternalValue] = useState(defaultValue === undefined || defaultValue === null ? '' : formatCurrencyInput(defaultValue));
  const value = controlledValue ?? internalValue;
  const parsedValue = parseCurrencyInput(value);
  const inputRef = useRef<HTMLInputElement>(null);

  const validate = (input: HTMLInputElement, rawValue: string, amount: number | null) => {
    const minimum = min === undefined ? null : Number(min);
    const maximum = max === undefined ? null : Number(max);
    const stepValue = step === 'any' ? null : Number(step);
    const stepBase = minimum ?? 0;
    const invalidStep = amount !== null && stepValue !== null
      && Math.abs((amount - stepBase) / stepValue - Math.round((amount - stepBase) / stepValue)) > 1e-8;

    input.setCustomValidity(
      rawValue.trim() !== '' && amount === null ? 'Bitte einen Betrag im deutschen Zahlenformat eingeben.'
        : amount !== null && minimum !== null && amount < minimum ? `Der Betrag muss mindestens ${formatCurrencyInput(minimum)} betragen.`
          : amount !== null && maximum !== null && amount > maximum ? `Der Betrag darf höchstens ${formatCurrencyInput(maximum)} betragen.`
            : invalidStep ? 'Bitte einen Betrag mit höchstens zwei Nachkommastellen eingeben.'
              : '',
    );
  };

  useEffect(() => {
    if (inputRef.current) validate(inputRef.current, value, parsedValue);
  }, [value, parsedValue, min, max, step]);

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
        validate(event.currentTarget, event.target.value, parseCurrencyInput(event.target.value));
        props.onChange?.(event);
      }}
      onBlur={(event) => {
        validate(event.currentTarget, event.target.value, parseCurrencyInput(event.target.value));
        if (parseCurrencyInput(event.target.value) !== null) {
          const formattedValue = formatCurrencyInput(event.target.value);
          if (controlledValue === undefined) setInternalValue(formattedValue);
          onValueChange?.(formattedValue);
        }
        props.onBlur?.(event);
      }}
    />
    <input type="hidden" name={name} value={parsedValue === null ? '' : parsedValue.toFixed(2)} />
  </>;
}
