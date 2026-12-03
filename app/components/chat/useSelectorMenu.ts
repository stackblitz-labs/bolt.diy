import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

export function useSelectorMenu(resetFocusOn?: boolean) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionsRef = useRef<(HTMLDivElement | null)[]>([]);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 150);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setQuery('');
      }
    };

    document.addEventListener('mousedown', handleClickOutside);

    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    setFocusedIndex(-1);
  }, [debouncedQuery, isOpen, resetFocusOn]);

  useEffect(() => {
    if (isOpen) {
      searchInputRef.current?.focus();
    }
  }, [isOpen]);

  useEffect(() => {
    if (focusedIndex >= 0) {
      optionsRef.current[focusedIndex]?.scrollIntoView({ block: 'nearest' });
    }
  }, [focusedIndex]);

  const resetSearch = () => {
    setQuery('');
    setDebouncedQuery('');
  };

  const clearSearch = () => {
    resetSearch();
    searchInputRef.current?.focus();
  };

  const closeAndReset = () => {
    setIsOpen(false);
    resetSearch();
  };

  const handleKeyDown = <T>(
    event: KeyboardEvent<HTMLDivElement>,
    options: readonly T[],
    select: (option: T) => void,
  ) => {
    if (!isOpen) {
      return;
    }

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setFocusedIndex((previous) => (previous + 1 >= options.length ? 0 : previous + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setFocusedIndex((previous) => (previous - 1 < 0 ? options.length - 1 : previous - 1));
        break;
      case 'Enter':
        event.preventDefault();

        if (focusedIndex >= 0 && focusedIndex < options.length) {
          select(options[focusedIndex]);
          closeAndReset();
        }

        break;
      case 'Escape':
        event.preventDefault();
        closeAndReset();
        break;
      case 'Tab':
        if (!event.shiftKey && focusedIndex === options.length - 1) {
          setIsOpen(false);
        }

        break;
      case 'k':
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          clearSearch();
        }

        break;
    }
  };

  return {
    query,
    setQuery,
    debouncedQuery,
    isOpen,
    setIsOpen,
    focusedIndex,
    searchInputRef,
    optionsRef,
    menuRef,
    clearSearch,
    closeAndReset,
    handleKeyDown,
  };
}
