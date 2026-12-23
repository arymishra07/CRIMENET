import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { DataTable } from '../../components/sentinel/core/data-table';

describe('DataTable', () => {
  const columns = [
    { header: 'ID', accessorKey: 'id' },
    { header: 'Name', accessorKey: 'name' }
  ] as any;
  const data = [
    { id: 1, name: 'Target Alpha' },
    { id: 2, name: 'Target Bravo' },
  ];

  it('renders headers correctly', () => {
    render(<DataTable columns={columns} data={data} />);
    expect(screen.getByText('ID')).toBeDefined();
    expect(screen.getByText('Name')).toBeDefined();
  });

  it('renders data rows correctly', () => {
    render(<DataTable columns={columns} data={data} />);
    expect(screen.getByText('Target Alpha')).toBeDefined();
    expect(screen.getByText('Target Bravo')).toBeDefined();
  });

  it('handles row clicks', () => {
    const handleRowClick = vi.fn();
    render(<DataTable columns={columns} data={data} onRowClick={handleRowClick} />);
    
    const row = screen.getByText('Target Alpha').closest('tr');
    if (row) {
      row.click();
    }
    
    expect(handleRowClick).toHaveBeenCalledWith(data[0]);
  });
});
