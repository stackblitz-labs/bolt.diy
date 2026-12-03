import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useSelectorMenu } from './useSelectorMenu';

afterEach(() => vi.useRealTimers());

it('keeps two menus independent and selects a debounced option by keyboard', () => {
  vi.useFakeTimers();

  const select = vi.fn();

  function Menu({ label }: { label: string }) {
    const menu = useSelectorMenu();
    const options = ['first', 'second'].filter((option) => option.includes(menu.debouncedQuery));

    return (
      <div ref={menu.menuRef} onKeyDown={(event) => menu.handleKeyDown(event, options, select)}>
        <button onClick={() => menu.setIsOpen(true)}>{label}</button>
        {menu.isOpen && (
          <>
            <input
              aria-label={label + ' search'}
              ref={menu.searchInputRef}
              value={menu.query}
              onChange={(event) => menu.setQuery(event.target.value)}
            />
            {options.map((option) => (
              <div key={option}>{option}</div>
            ))}
          </>
        )}
      </div>
    );
  }

  render(
    <>
      <Menu label="Models" />
      <Menu label="Providers" />
    </>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Models' }));

  const models = screen.getByRole('textbox', { name: 'Models search' });
  expect(document.activeElement).toBe(models);
  fireEvent.change(models, { target: { value: 'second' } });
  act(() => vi.advanceTimersByTime(150));
  expect(screen.queryByText('first')).toBeNull();
  fireEvent.keyDown(models, { key: 'ArrowDown' });
  fireEvent.keyDown(models, { key: 'Enter' });
  expect(select).toHaveBeenCalledExactlyOnceWith('second');

  fireEvent.click(screen.getByRole('button', { name: 'Providers' }));
  expect(screen.getByRole('textbox', { name: 'Providers search' })).toHaveProperty('value', '');
  expect(screen.queryByRole('textbox', { name: 'Models search' })).toBeNull();
});
