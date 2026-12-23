"use client";
import React from 'react';
import { useTable, tableFeatures, flexRender, type ColumnDef } from '@tanstack/react-table';

// No optional table features: sorting, filtering and paging are done by the server.
const features = tableFeatures({});

export interface DataTableProps<TData> {
  data: TData[];
  // Callers build their columns without the feature type, so it is left open here.
  columns: any[];
  className?: string;
  onRowClick?: (row: TData) => void;
}

export function DataTable<TData extends Record<string, any>>({ data, columns, className = '', onRowClick }: DataTableProps<TData>) {
  const table = useTable({ features, data, columns: columns as ColumnDef<typeof features, TData>[] });

  return (
    <div className={`border border-foreground/20 rounded-lg bg-background overflow-x-auto ${className}`}>
      <table className="w-full text-left text-sm">
        <thead className="bg-muted">
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id} className="border-b border-foreground/20">
              {headerGroup.headers.map((header) => (
                <th key={header.id} scope="col" className="px-4 py-3 font-semibold text-foreground/80 whitespace-nowrap">
                  {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr
              key={row.id}
              className={`border-b border-foreground/10 hover:bg-foreground/5 transition-colors ${onRowClick ? 'cursor-pointer' : ''}`}
              onClick={() => onRowClick?.(row.original)}
            >
              {row.getAllCells().map((cell) => (
                <td key={cell.id} className="px-4 py-2 whitespace-nowrap text-foreground/90">
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
