"use client";

import { cn } from "cn";
import { Search, X } from "lucide-react";
import { useRef } from "react";

import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

import { Input } from "./input";
import { FIELD, ICON_BUTTON } from "./styles";

/** A search by name, with the button that clears it. */
export function SearchField({
  label,
  value,
  onChange,
  className,
}: {
  /** What is searched, as placeholder and as accessible name. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={cn("relative", className)}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        ref={input}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={label}
        aria-label={label}
        autoComplete="off"
        enterKeyHint="search"
        maxLength={LABEL_MAX_LENGTH}
        className={`${FIELD} pr-11 pl-10.5 [&::-webkit-search-cancel-button]:hidden`}
      />
      {value !== "" ? (
        <button
          type="button"
          aria-label="Effacer la recherche"
          // The press leaves the focus where it is: a phone keyboard that is
          // open stays open for another search, one that is closed does not
          // come back over the list.
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            // Pressed from the keyboard: the button goes away with the text.
            if (document.activeElement === event.currentTarget) {
              input.current?.focus();
            }
            onChange("");
          }}
          // cn drops the `relative` of ICON_BUTTON: the button sits over the field.
          className={cn(ICON_BUTTON, "absolute top-0 right-0")}
        >
          <X aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
