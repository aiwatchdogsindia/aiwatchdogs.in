import { useRef, type InputHTMLAttributes } from 'react';

interface SearchFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  id: string;
  label: string;
  value: string;
  onValue: (next: string) => void;
}

/**
 * The inside of a search line: the box, and a Clear button while there is something in it. The
 * button goes away once it is used, so it hands the keyboard back to the box.
 */
export function SearchField({ id, label, value, onValue, ...input }: SearchFieldProps) {
  const box = useRef<HTMLInputElement>(null);
  return (
    <>
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <input
        autoComplete="off"
        enterKeyHint="search"
        {...input}
        ref={box}
        id={id}
        type="search"
        value={value}
        onChange={(e) => onValue(e.target.value)}
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onValue('');
            box.current?.focus();
          }}
        >
          Clear
        </button>
      )}
    </>
  );
}
