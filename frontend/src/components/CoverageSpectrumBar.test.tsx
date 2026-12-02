import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CoverageSpectrumBar, {
  PerspectiveSourceList,
  SourceBiasBadge,
  buildGroundNewsSearchUrl,
} from '@/components/CoverageSpectrumBar';
import type { NewsCoverage, NewsSubArticle } from '@/types/dashboard';

describe('CoverageSpectrumBar', () => {
  it('renders Left/Center/Right percentages, factuality mix, ownership, framing diff, and Ground News link', () => {
    const coverage: NewsCoverage = {
      source_count: 4,
      rated_count: 3,
      left_count: 1,
      center_count: 1,
      right_count: 1,
      left_pct: 33,
      center_pct: 34,
      right_pct: 33,
      bias_detail: { left: 0, lean_left: 1, center: 1, lean_right: 1, right: 0 },
      factuality_summary: 'HIGH',
      factuality_counts: { high: 3, mixed: 0, low: 1 },
      ownership_counts: { corporate: 2, public: 1, state: 1 },
      alignment_counts: { western: 3, state_ru: 1 },
      state_media_count: 1,
      state_media_pct: 25,
      blindspot: null,
      framing_diff: {
        side_a: 'Independent',
        side_b: 'STATE-RU',
        side_a_terms: ['embassy', 'civilians'],
        side_b_terms: ['military', 'targets'],
        side_a_sentiment: -0.62,
        side_b_sentiment: -0.1,
        summary: 'Independent emphasizes embassy, civilians; STATE-RU emphasizes military, targets',
      },
      ground_news_url: 'https://ground.news/search?q=Pacific+patrol',
    };

    render(<CoverageSpectrumBar coverage={coverage} headline="Pacific patrol" />);

    expect(screen.getByText('L 33%')).toBeTruthy();
    expect(screen.getByText('C 34%')).toBeTruthy();
    expect(screen.getByText('R 33%')).toBeTruthy();
    expect(screen.getByText('+1 STATE')).toBeTruthy();
    expect(screen.getByText('FACT: HIGH')).toBeTruthy();
    expect(screen.getByText('FACTUALITY MIX')).toBeTruthy();
    expect(screen.getByText(/corporate 2/i)).toBeTruthy();
    expect(screen.getByText(/FRAMING:/i)).toBeTruthy();
    const link = screen.getByRole('link', { name: /GROUND NEWS/i });
    expect(link.getAttribute('href')).toBe('https://ground.news/search?q=Pacific+patrol');
  });

  it('renders blindspot label and state media pills without misleading L/R bar for state-only stories', () => {
    const coverage: NewsCoverage = {
      source_count: 2,
      rated_count: 0,
      left_count: 0,
      center_count: 0,
      right_count: 0,
      left_pct: 0,
      center_pct: 0,
      right_pct: 0,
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
    expect(screen.queryByText('L 0%')).toBeNull();
  });

  it('renders SourceBiasBadge with dedicated state pill for state media', () => {
    render(
      <SourceBiasBadge
        meta={{
          canonical_name: 'TASS',
          bias: 'right',
          bias_bucket: 'state',
          factuality: 'low',
          alignment: 'state_ru',
          alignment_label: 'STATE-RU',
          ownership: 'State (Russian Federation)',
          ownership_category: 'state',
          is_state_media: true,
        }}
      />
    );

    expect(screen.getByText('STATE-RU')).toBeTruthy();
    expect(screen.queryByText('R')).toBeNull();
  });

  it('filters multi-source headlines by Left/Right/State tabs in PerspectiveSourceList', () => {
    const articles: NewsSubArticle[] = [
      {
        title: 'Left framing headline',
        link: 'https://nyt.example/1',
        source: 'NYT',
        risk_score: 7,
        source_meta: {
          canonical_name: 'NYT',
          bias: 'lean_left',
          bias_bucket: 'left',
          factuality: 'high',
          alignment: 'western',
          alignment_label: 'WESTERN',
          is_state_media: false,
        },
      },
      {
        title: 'Right framing headline',
        link: 'https://wsj.example/2',
        source: 'WSJ World',
        risk_score: 7,
        source_meta: {
          canonical_name: 'WSJ World',
          bias: 'lean_right',
          bias_bucket: 'right',
          factuality: 'high',
          alignment: 'western',
          alignment_label: 'WESTERN',
          is_state_media: false,
        },
      },
      {
        title: 'State wire headline',
        link: 'https://tass.example/3',
        source: 'TASS',
        risk_score: 7,
        source_meta: {
          canonical_name: 'TASS',
          bias: 'right',
          bias_bucket: 'state',
          factuality: 'low',
          alignment: 'state_ru',
          alignment_label: 'STATE-RU',
          is_state_media: true,
        },
      },
    ];

    render(<PerspectiveSourceList articles={articles} compact />);

    expect(screen.getByText('Left framing headline')).toBeTruthy();
    expect(screen.getByText('Right framing headline')).toBeTruthy();
    expect(screen.getByText('State wire headline')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'STATE (1)' }));
    expect(screen.queryByText('Left framing headline')).toBeNull();
    expect(screen.getByText('State wire headline')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'RIGHT (1)' }));
    expect(screen.getByText('Right framing headline')).toBeTruthy();
    expect(screen.queryByText('State wire headline')).toBeNull();
  });

  it('builds a clean Ground News search fallback URL', () => {
    expect(buildGroundNewsSearchUrl('Taiwan strait naval drill')).toBe(
      'https://ground.news/search?q=Taiwan%20strait%20naval%20drill'
    );
  });
});
