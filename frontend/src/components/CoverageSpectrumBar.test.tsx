import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CoverageSpectrumBar, {
  SourceBiasBadge,
  buildGroundNewsSearchUrl,
} from '@/components/CoverageSpectrumBar';
import type { NewsCoverage } from '@/types/dashboard';

describe('CoverageSpectrumBar', () => {
  it('renders Left/Center/Right percentages and Ground News search link', () => {
    const coverage: NewsCoverage = {
      source_count: 3,
      rated_count: 3,
      left_count: 1,
      center_count: 1,
      right_count: 1,
      left_pct: 33,
      center_pct: 34,
      right_pct: 33,
      factuality_summary: 'HIGH',
      alignment_counts: { western: 2, indo_pacific: 1 },
      state_media_count: 0,
      state_media_pct: 0,
      blindspot: null,
      ground_news_url: 'https://ground.news/search?q=Pacific+patrol',
    };

    render(<CoverageSpectrumBar coverage={coverage} headline="Pacific patrol" />);

    expect(screen.getByText('L 33%')).toBeTruthy();
    expect(screen.getByText('C 34%')).toBeTruthy();
    expect(screen.getByText('R 33%')).toBeTruthy();
    expect(screen.getByText('FACT: HIGH')).toBeTruthy();
    const link = screen.getByRole('link', { name: /GROUND NEWS/i });
    expect(link.getAttribute('href')).toBe('https://ground.news/search?q=Pacific+patrol');
  });

  it('renders blindspot label and state media pills', () => {
    const coverage: NewsCoverage = {
      source_count: 2,
      rated_count: 2,
      left_count: 0,
      center_count: 0,
      right_count: 2,
      left_pct: 0,
      center_pct: 0,
      right_pct: 100,
      factuality_summary: 'LOW',
      alignment_counts: { state_ru: 2 },
      state_media_count: 2,
      state_media_pct: 100,
      blindspot: {
        type: 'state_only',
        label: 'STATE MEDIA ONLY',
        reason: 'Reported only by state-controlled media (STATE-RU).',
      },
      ground_news_url: 'https://ground.news/search?q=Voronezh',
    };

    render(<CoverageSpectrumBar coverage={coverage} headline="Voronezh" compact />);

    expect(screen.getByText('STATE MEDIA ONLY')).toBeTruthy();
    expect(screen.getByText(/state-ru 2/i)).toBeTruthy();
  });

  it('renders SourceBiasBadge with state alignment pill', () => {
    render(
      <SourceBiasBadge
        meta={{
          canonical_name: 'TASS',
          bias: 'right',
          bias_bucket: 'right',
          factuality: 'low',
          alignment: 'state_ru',
          alignment_label: 'STATE-RU',
          ownership: 'State (Russian Federation)',
          is_state_media: true,
        }}
      />
    );

    expect(screen.getByText('R')).toBeTruthy();
    expect(screen.getByText('STATE-RU')).toBeTruthy();
  });

  it('builds a clean Ground News search fallback URL', () => {
    expect(buildGroundNewsSearchUrl('Taiwan strait naval drill')).toBe(
      'https://ground.news/search?q=Taiwan%20strait%20naval%20drill'
    );
  });
});
