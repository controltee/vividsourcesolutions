// shell.js — persistent rail nav, auto-expanded active branch, shared site &
// navigation caches, and mobile drawer.

import { qs, qsa, el, slugify, projectHref, routeSlugs } from './util.js';
const clientHref = (slug) => `/clients/${encodeURIComponent(slug)}`;
import { supabase } from './supabase.js';
import './work-navigation.js';

const NAV_KEY = 'ct:nav:v6';
const NAV_TTL = 5 * 60 * 1000;
const SITE_KEY = 'ct:site:v2';
const SITE_TTL = 5 * 60 * 1000;
const STAMP_KEY = 'ct:content-stamp';
const DESKTOP = window.matchMedia('(min-width: 900px)');

export function contentStamp() {
  try {
    const raw = Number(localStorage.getItem(STAMP_KEY));
    return Number.isFinite(raw) ? raw : 0;
  } catch {
    return 0;
  }
}

export function isCacheFresh(cached, ttl = SITE_TTL) {
  return Boolean(cached) && Date.now() - cached.t < ttl && cached.t >= contentStamp();
}

// --- Shared Site Content Cache ---------------------------------------------
let siteContentPromise = null;

export function getSiteContent() {
  try {
    const cached = JSON.parse(sessionStorage.getItem(SITE_KEY));
    if (isCacheFresh(cached, SITE_TTL) && cached.settings) {
      return Promise.resolve(cached.settings);
    }
  } catch {
    /* refetch */
  }

  if (!siteContentPromise) {
    siteContentPromise = supabase
      .from('site_content')
      .select('id, content')
      .then(({ data, error }) => {
        siteContentPromise = null;
        if (error) throw error;
        const settings = Object.fromEntries((data || []).map((row) => [row.id, row.content]));
        try {
          sessionStorage.setItem(SITE_KEY, JSON.stringify({ t: Date.now(), settings }));
        } catch {
          /* storage blocked */
        }
        return settings;
      })
      .catch((err) => {
        siteContentPromise = null;
        throw err;
      });
  }

  return siteContentPromise;
}

// --- Shared Navigation & Ordered Projects Cache ----------------------------
let navPromise = null;

export function getNavData() {
  try {
    const cached = JSON.parse(sessionStorage.getItem(NAV_KEY));
    if (isCacheFresh(cached, NAV_TTL) && Array.isArray(cached.groups)) {
      return Promise.resolve(cached);
    }
  } catch {
    /* refetch */
  }

  if (!navPromise) {
    navPromise = Promise.all([
      supabase.from('categories').select('id, name, slug, sort_order').order('sort_order'),
      supabase
        .from('projects')
        .select('id, title, slug, category_id, client_id, sort_order, clients(*)')
        .eq('is_published', true)
        .order('sort_order')
        .order('title'),
    ])
      .then(([cats, projs]) => {
        navPromise = null;
        if (cats.error) throw cats.error;
        if (projs.error) throw projs.error;

        const catOrder = new Map(cats.data.map((c) => [c.id, c.sort_order ?? 0]));
        const catById = new Map(cats.data.map((c) => [c.id, c]));
        const byCategory = new Map();

        const validProjects = projs.data.filter((p) => p.slug);
        for (const p of validProjects) {
          if (!byCategory.has(p.category_id)) byCategory.set(p.category_id, []);
          byCategory.get(p.category_id).push(p);
        }

        const groups = cats.data
          .map((c) => {
            const raw = byCategory.get(c.id) || [];
            return {
              id: c.id,
              slug: c.slug,
              name: c.name,
              count: raw.length,
              items: nestRepeatClients(raw),
            };
          })
          .filter((g) => g.items.length > 0);

        const orderedProjects = [...validProjects]
          .sort(
            (a, b) =>
              (catOrder.get(a.category_id) ?? 999) - (catOrder.get(b.category_id) ?? 999) ||
              (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
              a.title.localeCompare(b.title)
          )
          .map((p) => ({
            slug: p.slug,
            title: p.title,
            categoryName: catById.get(p.category_id)?.name || '',
          }));

        const payload = { t: Date.now(), groups, orderedProjects };
        try {
          sessionStorage.setItem(NAV_KEY, JSON.stringify(payload));
        } catch {
          /* storage blocked */
        }
        return payload;
      })
      .catch((err) => {
        navPromise = null;
        throw err;
      });