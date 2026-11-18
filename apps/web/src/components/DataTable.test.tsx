import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../lib/i18n';
import { DataTable } from './DataTable';
import { Drawer } from './ui';

const rows = [{ id: '1', n: 'Charlie', v: 30 }, { id: '2', n: 'alice', v: 5 }, { id: '3', n: 'Bob', v: 12 }];
const cols = [{ head: 'Name', sort: (r: any) => r.n, cell: (r: any) => r.n }, { head: 'Value', sort: (r: any) => r.v, cell: (r: any) => r.v }];
const names = () => within(screen.getAllByRole('rowgroup')[1]).getAllByRole('row').map((r) => r.textContent);

describe('DataTable sorting', () => {
  it('sorts ascending, descending, then back to original order', () => {
    render(<I18nProvider><DataTable rows={rows} cols={cols} /></I18nProvider>);
    expect(names()).toEqual(['Charlie30', 'alice5', 'Bob12']);
    fireEvent.click(screen.getByText('Value')); expect(names()).toEqual(['alice5', 'Bob12', 'Charlie30']); // numeric, not text
    fireEvent.click(screen.getByText('Value')); expect(names()).toEqual(['Charlie30', 'Bob12', 'alice5']);
    fireEvent.click(screen.getByText('Value')); expect(names()).toEqual(['Charlie30', 'alice5', 'Bob12']);
  });
  it('sorts text case-insensitively and exposes aria-sort', () => {
    render(<I18nProvider><DataTable rows={rows} cols={cols} /></I18nProvider>);
    fireEvent.click(screen.getByText('Name'));
    expect(names()).toEqual(['alice5', 'Bob12', 'Charlie30']);
    expect(screen.getByText('Name').closest('th')).toHaveAttribute('aria-sort', 'ascending');
  });
});
describe('Drawer', () => {
  it('closes on Escape and on backdrop click', () => {
    let closed = 0;
    const { container } = render(<I18nProvider><Drawer title="Panel" onClose={() => closed++}><p>content</p></Drawer></I18nProvider>);
    expect(screen.getByRole('dialog', { name: 'Panel' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' }); expect(closed).toBe(1);
    fireEvent.mouseDown(container.querySelector('.drawer-bg')!); expect(closed).toBe(2);
  });
});
