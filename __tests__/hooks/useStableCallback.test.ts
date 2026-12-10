import { renderHook } from '@testing-library/react';
import { useStableCallback } from '../../hooks/useStableCallback';

describe('useStableCallback', () => {
  it('keeps one function across renders that calls the latest callback', () => {
    const { result, rerender } = renderHook(({ suffix }) => useStableCallback((name: string) => `${name}${suffix}`), {
      initialProps: { suffix: '!' },
    });
    const first = result.current;

    rerender({ suffix: '?' });

    expect(result.current).toBe(first);
    expect(result.current('Ada')).toBe('Ada?');
  });
});
