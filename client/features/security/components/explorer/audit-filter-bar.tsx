"use client";

import React, { useState } from 'react';
import { 
  Filter, 
  X, 
  Search, 
  Calendar, 
  Shield, 
  User, 
  FolderGit2, 
  Network, 
  Activity, 
  Check, 
  RotateCcw,
  Clock
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import type { AuditFilterState } from './types';

interface AuditFilterBarProps {
  filters: AuditFilterState;
  onFilterChange: (filters: AuditFilterState) => void;
  onReset: () => void;
  activeCount: number;
}

export function AuditFilterBar({
  filters,
  onFilterChange,
  onReset,
  activeCount,
}: AuditFilterBarProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  const setFilter = (key: keyof AuditFilterState, val: string) => {
    onFilterChange({
      ...filters,
      [key]: val,
    });
  };

  const actionsList = [
    'ALL',
    'BREAK_GLASS',
    'TRIPWIRE_HIT',
    'CASE_UPDATE',
    'EVIDENCE_UPLOAD',
    'WARRANT_APPROVE',
    'PERMISSION_DENIED',
    'LOGIN',
    'EXPORT',
  ];

  const outcomesList = ['ALL', 'SUCCESS', 'DENIED', 'ERROR'];
  const actorsList = ['ALL', 'USER', 'SYSTEM', 'SERVICE'];
  const timeRanges = [
    { label: 'All Time', value: 'all' },
    { label: 'Last 15m', value: '15m' },
    { label: 'Last 1h', value: '1h' },
    { label: 'Last 24h', value: '24h' },
    { label: 'Last 7d', value: '7d' },
  ];

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      {/* Top Search & Primary Action Row */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={filters.search}
            onChange={(e) => setFilter('search', e.target.value)}
            placeholder="Search across request ID, user, case, resource ID, or justification..."
            className="pl-9 h-9 text-xs font-mono"
          />
          {filters.search && (
            <button
              type="button"
              onClick={() => setFilter('search', '')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant={showAdvanced ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="h-9 text-xs gap-1.5"
          >
            <Filter className="w-3.5 h-3.5" />
            <span>Filters</span>
            {activeCount > 0 && (
              <Badge variant="default" className="h-4.5 px-1.5 text-[10px] ml-1">
                {activeCount}
              </Badge>
            )}
          </Button>

          {activeCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onReset}
              className="h-9 text-xs text-muted-foreground hover:text-destructive gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </Button>
          )}
        </div>
      </div>

      {/* Primary Filter Chips Bar */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        {/* Outcome Chips */}
        <span className="text-[11px] font-semibold text-muted-foreground mr-1">
          Outcome:
        </span>
        {outcomesList.map((outcome) => {
          const isSelected = (filters.outcome || 'ALL') === outcome;
          return (
            <button
              key={outcome}
              type="button"
              onClick={() => setFilter('outcome', outcome === 'ALL' ? '' : outcome)}
              className={`px-2.5 py-1 rounded-full text-xs font-medium transition-all ${
                isSelected
                  ? outcome === 'DENIED'
                    ? 'bg-destructive text-destructive-foreground font-semibold'
                    : outcome === 'SUCCESS'
                    ? 'bg-emerald-600 text-white font-semibold'
                    : 'bg-primary text-primary-foreground font-semibold'
                  : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {outcome}
            </button>
          );
        })}

        <div className="h-4 w-px bg-border mx-1.5 hidden sm:block" />

        {/* Actor Chips */}
        <span className="text-[11px] font-semibold text-muted-foreground mr-1">
          Actor:
        </span>
        {actorsList.map((actor) => {
          const isSelected = (filters.actor || 'ALL') === actor;
          return (
            <button
              key={actor}
              type="button"
              onClick={() => setFilter('actor', actor === 'ALL' ? '' : actor)}
              className={`px-2.5 py-1 rounded-full text-xs font-medium transition-all ${
                isSelected
                  ? 'bg-primary text-primary-foreground font-semibold'
                  : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {actor}
            </button>
          );
        })}

        <div className="h-4 w-px bg-border mx-1.5 hidden sm:block" />

        {/* Time Range Chips */}
        <span className="text-[11px] font-semibold text-muted-foreground mr-1">
          Time:
        </span>
        {timeRanges.map((range) => {
          const isSelected = (filters.timeRange || 'all') === range.value;
          return (
            <button
              key={range.value}
              type="button"
              onClick={() => setFilter('timeRange', range.value)}
              className={`px-2.5 py-1 rounded-full text-xs font-medium transition-all ${
                isSelected
                  ? 'bg-primary text-primary-foreground font-semibold'
                  : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {range.label}
            </button>
          );
        })}
      </div>

      {/* Advanced Extended Filter Inputs (Action, Case, Resource, IP) */}
      {showAdvanced && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-border/60">
          {/* Action Selector */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
              <Activity className="w-3 h-3" />
              Action Type
            </label>
            <select
              value={filters.action || ''}
              onChange={(e) => setFilter('action', e.target.value)}
              className="h-8 text-xs font-mono rounded-md border border-input bg-background px-2.5 text-foreground"
            >
              <option value="">All Actions</option>
              {actionsList.filter(a => a !== 'ALL').map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </select>
          </div>

          {/* Case Filter */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
              <FolderGit2 className="w-3 h-3" />
              Case ID
            </label>
            <Input
              value={filters.caseId}
              onChange={(e) => setFilter('caseId', e.target.value)}
              placeholder="e.g. CASE-DEL-2026-042"
              className="h-8 text-xs font-mono"
            >
            </Input>
          </div>

          {/* Resource Filter */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
              <Shield className="w-3 h-3" />
              Resource Type
            </label>
            <Input
              value={filters.resource}
              onChange={(e) => setFilter('resource', e.target.value)}
              placeholder="e.g. case, evidence, warrant"
              className="h-8 text-xs font-mono"
            />
          </div>

          {/* IP Filter */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
              <Network className="w-3 h-3" />
              Client IP
            </label>
            <Input
              value={filters.ip}
              onChange={(e) => setFilter('ip', e.target.value)}
              placeholder="e.g. 10.14.88.24"
              className="h-8 text-xs font-mono"
            />
          </div>
        </div>
      )}

      {/* Active Filter Summary Badges */}
      {activeCount > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
          <span className="text-[11px] text-muted-foreground">Active:</span>
          {filters.outcome && (
            <Badge variant="secondary" className="gap-1 font-mono text-[11px]">
              outcome: {filters.outcome}
              <X className="w-3 h-3 cursor-pointer" onClick={() => setFilter('outcome', '')} />
            </Badge>
          )}
          {filters.actor && (
            <Badge variant="secondary" className="gap-1 font-mono text-[11px]">
              actor: {filters.actor}
              <X className="w-3 h-3 cursor-pointer" onClick={() => setFilter('actor', '')} />
            </Badge>
          )}
          {filters.action && (
            <Badge variant="secondary" className="gap-1 font-mono text-[11px]">
              action: {filters.action}
              <X className="w-3 h-3 cursor-pointer" onClick={() => setFilter('action', '')} />
            </Badge>
          )}
          {filters.caseId && (
            <Badge variant="secondary" className="gap-1 font-mono text-[11px]">
              case: {filters.caseId}
              <X className="w-3 h-3 cursor-pointer" onClick={() => setFilter('caseId', '')} />
            </Badge>
          )}
          {filters.resource && (
            <Badge variant="secondary" className="gap-1 font-mono text-[11px]">
              resource: {filters.resource}
              <X className="w-3 h-3 cursor-pointer" onClick={() => setFilter('resource', '')} />
            </Badge>
          )}
          {filters.ip && (
            <Badge variant="secondary" className="gap-1 font-mono text-[11px]">
              ip: {filters.ip}
              <X className="w-3 h-3 cursor-pointer" onClick={() => setFilter('ip', '')} />
            </Badge>
          )}
          {filters.timeRange && filters.timeRange !== 'all' && (
            <Badge variant="secondary" className="gap-1 font-mono text-[11px]">
              time: {filters.timeRange}
              <X className="w-3 h-3 cursor-pointer" onClick={() => setFilter('timeRange', 'all')} />
            </Badge>
          )}
          {filters.search && (
            <Badge variant="secondary" className="gap-1 font-mono text-[11px]">
              query: &quot;{filters.search}&quot;
              <X className="w-3 h-3 cursor-pointer" onClick={() => setFilter('search', '')} />
            </Badge>
          )}
        </div>
      )}
    </div>
  );
}
