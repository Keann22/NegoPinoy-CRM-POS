'use client';

import React from 'react';
import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useTheme } from '@/components/theme-provider';
import { cn } from '@/lib/utils';

interface ThemeToggleProps {
  className?: string;
  showLabel?: boolean;
}

/**
 * Compact 1-click Night Mode / Light Mode toggle button for headers and login.
 */
export function ThemeToggle({ className, showLabel = true }: ThemeToggleProps) {
  const { resolvedTheme, mounted, toggleTheme } = useTheme();
  const isDark = mounted && resolvedTheme === 'dark';
  const label = isDark ? 'Switch to Light Mode' : 'Switch to Night Mode';

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className={cn(
        'h-8 gap-1.5 px-2.5 text-xs border-border/80 bg-background/80 hover:bg-muted',
        className,
      )}
    >
      {!mounted ? (
        <Moon className="h-3.5 w-3.5 text-muted-foreground" />
      ) : isDark ? (
        <Sun className="h-3.5 w-3.5 text-amber-400" />
      ) : (
        <Moon className="h-3.5 w-3.5 text-slate-600" />
      )}
      {showLabel && (
        <span className="hidden sm:inline">{mounted && isDark ? 'Light' : 'Night'}</span>
      )}
    </Button>
  );
}

/**
 * Menu items for toggling Night Mode or matching device theme inside the user dropdown.
 */
export function ThemeDropdownItems() {
  const { theme, resolvedTheme, mounted, setTheme, toggleTheme } = useTheme();
  const isDark = mounted && resolvedTheme === 'dark';
  const isSystem = mounted && theme === 'system';

  return (
    <>
      <DropdownMenuItem onClick={toggleTheme}>
        {isDark ? (
          <Sun className="mr-2 h-4 w-4 text-amber-400" />
        ) : (
          <Moon className="mr-2 h-4 w-4" />
        )}
        <span>{isDark ? 'Light Mode' : 'Night Mode'}</span>
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => setTheme('system')}>
        <Monitor className="mr-2 h-4 w-4" />
        <span>Match Device Theme</span>
        {isSystem && <Check className="ml-auto h-3.5 w-3.5 text-primary" />}
      </DropdownMenuItem>
    </>
  );
}
