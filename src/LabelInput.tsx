import { useId, useState } from 'react';

export default function LabelInput({ initialLabels, suggestions }: { initialLabels: string[]; suggestions: string[] }) {
  const id = useId();
  const [labels, setLabels] = useState(initialLabels);
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const draft = query.trim();
  const candidates = draft
    ? suggestions.filter((label) => !/\s/u.test(label) && label.toLocaleLowerCase('de').startsWith(draft.toLocaleLowerCase('de')) && !labels.includes(label))
    : [];
  const matches = focused ? candidates : [];
  const addLabel = (value: string) => {
    const label = value.trim();
    if (!label || label.length > 100 || labels.length >= 20) return;
    setLabels((current) => current.includes(label) ? current : [...current, label]);
    setQuery('');
    setActiveIndex(-1);
  };
  const updateQuery = (value: string) => {
    const parts = value.split(/\s+/u);
    const remainder = parts.pop() ?? '';
    const next = [...labels];
    for (const part of parts) {
      if (part && part.length <= 100 && next.length < 20 && !next.includes(part)) next.push(part);
    }
    setLabels(next);
    setQuery(next.length < 20 ? remainder : '');
    setFocused(true);
    setActiveIndex(-1);
  };
  return <div className="label-editor">
    <label htmlFor={id}>Labels</label>
    <div className="label-editor-control">
      {labels.map((label) => <span className="label-chip" key={label}>
        {label}<input type="hidden" name="labels" value={label} />
        <button type="button" aria-label={`Label ${label} entfernen`} onClick={() => setLabels((current) => current.filter((value) => value !== label))}>×</button>
      </span>)}
      {draft && !labels.includes(draft) && <input type="hidden" name="labels" value={draft} />}
      <input id={id} role="combobox" aria-autocomplete="list" aria-expanded={matches.length > 0}
        aria-controls={`${id}-suggestions`} aria-activedescendant={activeIndex >= 0 && matches[activeIndex] ? `${id}-option-${activeIndex}` : undefined}
        value={query} maxLength={100} placeholder="Label hinzufügen …" autoComplete="off"
        disabled={labels.length >= 20}
        onFocus={() => setFocused(true)}
        onBlur={() => { addLabel(query); setFocused(false); }}
        onChange={(event) => {
          if ((event.nativeEvent as InputEvent).isComposing) setQuery(event.target.value);
          else updateQuery(event.target.value);
        }}
        onCompositionEnd={(event) => updateQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === ' ') {
            event.preventDefault();
            addLabel(query);
          } else if (event.key === 'Enter') {
            event.preventDefault();
            addLabel(activeIndex >= 0 && matches[activeIndex] ? matches[activeIndex] : query);
          } else if (event.key === 'ArrowDown' && candidates.length) {
            event.preventDefault(); setFocused(true); setActiveIndex((index) => (index + 1) % candidates.length);
          } else if (event.key === 'ArrowUp' && candidates.length) {
            event.preventDefault(); setFocused(true); setActiveIndex((index) => index <= 0 ? candidates.length - 1 : index - 1);
          } else if (event.key === 'Escape') {
            event.preventDefault(); setFocused(false); setActiveIndex(-1);
          }
        }} />
    </div>
    {matches.length > 0 && <ul id={`${id}-suggestions`} className="label-suggestions" role="listbox">
      {matches.map((label, index) => <li role="option" id={`${id}-option-${index}`} aria-selected={activeIndex === index} key={label}
        onMouseDown={(event) => event.preventDefault()} onClick={() => addLabel(label)}>{label}</li>)}
    </ul>}
    <small>Mit Leertaste oder Enter hinzufügen, mit × entfernen. Maximal 20 Labels.</small>
  </div>;
}
