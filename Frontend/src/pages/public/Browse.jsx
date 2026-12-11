import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { formatBHD, yearRange } from '../../utils/format';
import { getParts } from '../../api/parts';
import SaveButton from '../../components/SaveButton';
import { Rating } from '../../components/Rating';
import useAutoRefresh from '../../hooks/useAutoRefresh';
import { rememberBrowse } from '../../utils/lastBrowse';

// Nothing is filtered until the visitor chooses a filter.
const EMPTY_FILTERS = {
    query: '',
    sort: 'newest',
    categories: [],
    make: '',
    year: '',
    conditions: [],
    min: '',
    max: '',
};

// Filters live in the address (?q=…&cat=…), so Back from a part, a refresh or
// a shared link shows the same results instead of resetting them.
const PARAM = { query: 'q', sort: 'sort', make: 'make', year: 'year', min: 'min', max: 'max' };
const LIST_PARAM = { categories: 'cat', conditions: 'cond' };

function readFilters(params) {
    const f = { ...EMPTY_FILTERS };
    for (const [key, name] of Object.entries(PARAM)) f[key] = params.get(name) ?? EMPTY_FILTERS[key];
    for (const [key, name] of Object.entries(LIST_PARAM)) f[key] = params.getAll(name);
    return f;
}

function writeFilters(f) {
    const params = new URLSearchParams();
    for (const [key, name] of Object.entries(PARAM)) if (f[key] !== '' && f[key] !== EMPTY_FILTERS[key]) params.set(name, f[key]);
    for (const [key, name] of Object.entries(LIST_PARAM)) f[key].forEach((v) => params.append(name, v));
    return params;
}

const YEARS = Array.from({ length: 2026 - 2010 + 1 }, (_, i) => String(2026 - i));

const distinct = (list, key) => [...new Set((list ?? []).map((p) => p[key]))].sort();

const toggle = (list, value) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

function applyFilters(parts, f) {
    const q = f.query.trim().toLowerCase();
    const min = f.min === '' ? null : Number(f.min);
    const max = f.max === '' ? null : Number(f.max);

    const result = parts.filter((p) => {
        if (q && !`${p.name} ${p.make} ${p.model} ${p.partNumber ?? ''} ${p.id}`.toLowerCase().includes(q)) return false;
        if (f.categories.length && !f.categories.includes(p.category)) return false;
        if (f.make && p.make !== f.make) return false;
        if (f.year && !(p.yearFrom <= Number(f.year) && Number(f.year) <= p.yearTo)) return false;
        if (f.conditions.length && !f.conditions.includes(p.condition)) return false;
        if (min !== null && p.price < min) return false;
        if (max !== null && p.price > max) return false;
        return true;
    });

    if (f.sort === 'price-asc') result.sort((a, b) => a.price - b.price);
    if (f.sort === 'price-desc') result.sort((a, b) => b.price - a.price);
    return result;
}

export default function Browse() {
    // Filters apply live as you change them; the Search / Apply buttons just confirm.
    const [params, setParams] = useSearchParams();
    const draft = useMemo(() => readFilters(params), [params]);
    const applied = draft;
    // Typing or ticking a filter replaces the history entry, so Back leaves
    // Browse instead of stepping through every keystroke.
    const setDraft = (next) => setParams(writeFilters(typeof next === 'function' ? next(draft) : next), { replace: true });

    // Remember these results for the "Back to browse" buttons.
    const search = params.toString();
    useEffect(() => rememberBrowse(search ? `?${search}` : ''), [search]);

    const [parts, setParts] = useState(null);
    const [loadError, setLoadError] = useState('');

    // Reloaded whenever the tab comes back into view, so parts someone else
    // has just bought disappear without a manual refresh.
    const load = useCallback(() => {
        getParts().then((p) => { setParts(p); setLoadError(''); }).catch((e) => setLoadError(e.message));
    }, []);
    useEffect(load, [load]);
    useAutoRefresh(load);

    const makes = useMemo(() => distinct(parts, 'make'), [parts]);
    const categories = useMemo(() => distinct(parts, 'category'), [parts]);
    const conditionOptions = useMemo(() => distinct(parts, 'condition'), [parts]);
    const results = useMemo(() => applyFilters(parts ?? [], applied), [parts, applied]);

    const update = (patch) => setDraft((d) => ({ ...d, ...patch }));
    const submit = (e) => e.preventDefault();
    const clearAll = () => setDraft(EMPTY_FILTERS);
    const removeChip = (patch) => update(patch);

    const chips = [
        ...applied.categories.map((c) => ({ label: c, patch: { categories: applied.categories.filter((v) => v !== c) } })),
        ...(applied.make ? [{ label: applied.make, patch: { make: '' } }] : []),
        ...(applied.year ? [{ label: `Year ${applied.year}`, patch: { year: '' } }] : []),
        ...applied.conditions.map((c) => ({ label: c, patch: { conditions: applied.conditions.filter((v) => v !== c) } })),
        ...(applied.min !== '' ? [{ label: `Min BHD ${applied.min}`, patch: { min: '' } }] : []),
        ...(applied.max !== '' ? [{ label: `Max BHD ${applied.max}`, patch: { max: '' } }] : []),
    ];

    return (
        <div className="browse-layout">
            <form className="filters-panel" aria-label="Filters" onSubmit={submit}>
                <h2 className="sidebar-title">Narrow it down</h2>

                <fieldset className="filter-fieldset">
                    <legend>Category</legend>
                    {categories.map((c) => (
                        <label key={c} className="check-row">
                            <input
                                type="checkbox"
                                checked={draft.categories.includes(c)}
                                onChange={() => update({ categories: toggle(draft.categories, c) })}
                            />
                            {c}
                        </label>
                    ))}
                </fieldset>

                <div className="form-group">
                    <label htmlFor="filter-make">Make</label>
                    <select id="filter-make" className="form-input" value={draft.make} onChange={(e) => update({ make: e.target.value })}>
                        <option value="">All makes</option>
                        {makes.map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                </div>

                <div className="form-group">
                    <label htmlFor="filter-year">Model year</label>
                    <select id="filter-year" className="form-input" value={draft.year} onChange={(e) => update({ year: e.target.value })}>
                        <option value="">Any year</option>
                        {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                    </select>
                </div>

                <fieldset className="filter-fieldset">
                    <legend>Condition</legend>
                    {conditionOptions.map((c) => (
                        <label key={c} className="check-row">
                            <input
                                type="checkbox"
                                checked={draft.conditions.includes(c)}
                                onChange={() => update({ conditions: toggle(draft.conditions, c) })}
                            />
                            {c}
                        </label>
                    ))}
                </fieldset>

                <fieldset className="filter-fieldset">
                    <legend>Price (BHD)</legend>
                    <div className="price-inputs">
                        <div>
                            <label htmlFor="price-min" className="sr-only">Minimum price in BHD</label>
                            <input id="price-min" type="number" min="0" className="form-input" placeholder="Min" value={draft.min} onChange={(e) => update({ min: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="price-max" className="sr-only">Maximum price in BHD</label>
                            <input id="price-max" type="number" min="0" className="form-input" placeholder="Max" value={draft.max} onChange={(e) => update({ max: e.target.value })} />
                        </div>
                    </div>
                </fieldset>

                <button type="submit" className="btn-primary" style={{ width: '100%' }}>Apply filters</button>
                <p style={{ marginTop: '0.75rem' }}>
                    <button type="button" className="text-button" onClick={clearAll}>Clear all filters</button>
                </p>
            </form>

            <section className="browse-results" aria-labelledby="browse-title">
                <div className="hero">
                    <p className="hero-scribble">pre-loved parts, real people</p>
                    <h2 id="browse-title">Give a good part a second life.</h2>
                    <p className="hero-sub">
                        Honest secondhand car parts from local sellers. Somebody&apos;s spare could be exactly what your car needs.
                    </p>
                </div>

                <form className="filter-toolbar" role="search" aria-label="Search parts" onSubmit={submit}>
                    <div className="filter-search">
                        <label htmlFor="part-search">Search parts</label>
                        <input
                            id="part-search"
                            type="search"
                            className="form-input"
                            placeholder="Part name, make, model or part number"
                            value={draft.query}
                            onChange={(e) => update({ query: e.target.value })}
                        />
                    </div>
                    <div className="filter-status">
                        <label htmlFor="part-sort">Sort by</label>
                        <select id="part-sort" className="form-input" value={draft.sort} onChange={(e) => update({ sort: e.target.value })}>
                            <option value="newest">Newest first</option>
                            <option value="price-asc">Price: low to high</option>
                            <option value="price-desc">Price: high to low</option>
                        </select>
                    </div>
                    <button type="submit" className="btn-primary">Search</button>
                </form>

                {chips.length > 0 && (
                    <div className="chip-row">
                        <span className="listing-meta">Active filters:</span>
                        <ul className="chip-list">
                            {chips.map((chip) => (
                                <li key={chip.label}>
                                    <button type="button" className="chip" onClick={() => removeChip(chip.patch)}>
                                        {chip.label} <span aria-hidden="true">×</span>
                                        <span className="sr-only"> (remove filter)</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        <button type="button" className="text-button" onClick={clearAll}>Clear all</button>
                    </div>
                )}

                {loadError && <div className="banner" role="alert">{loadError}. Make sure the backend is running.</div>}

                <h3 className="results-count" role="status" aria-live="polite">
                    {parts === null ? (loadError ? '' : 'Rummaging through the shelves…') : `${results.length} ${results.length === 1 ? 'find' : 'finds'} for you`}
                </h3>

                {parts === null ? null : results.length === 0 ? (
                    <div className="card empty-state">
                        <h4 className="delete-title">Nothing on the shelf matches that</h4>
                        <p className="delete-description">Try fewer filters, a different part name or a wider price range.</p>
                        <button type="button" className="btn-secondary" onClick={clearAll}>Clear all filters</button>
                    </div>
                ) : (
                    <ul className="part-grid">
                        {results.map((p, i) => (
                            <li key={p.id} className="part-card clickable-card">
                                {p.imageUrl
                                    ? <img className="photo-placeholder part-photo" src={p.imageUrl} alt="" width="300" height="140"
                                        loading={i < 4 ? 'eager' : 'lazy'} fetchPriority={i < 2 ? 'high' : 'auto'} decoding="async" />
                                    : <div className="photo-placeholder" aria-hidden="true"><span>⚙</span></div>}
                                <div className="part-card-body">
                                    {/* The title link stretches over the whole card, so any part of it opens the part. */}
                                    <h4 className="part-card-title">
                                        <Link to={`/parts/${p.id}`} className="card-link">{p.name}</Link>
                                    </h4>
                                    <p className="listing-meta">{yearRange(p)} · {p.make} {p.model} · {p.partNumber ?? p.id}</p>
                                    <p className="listing-meta">
                                        <span className="tag">{p.condition}</span> {p.stock > 0 ? 'In stock' : 'Out of stock'}
                                    </p>
                                    <p className="price-card">{formatBHD(p.price)}</p>
                                    <p className="listing-meta seller-line">sold by {p.seller} <Rating rating={p.sellerRating} /></p>
                                    <SaveButton partId={p.id} name={p.name} />
                                </div>
                            </li>
                        ))}
                    </ul>
                )}

                {parts !== null && <p className="listing-meta" style={{ marginTop: '1rem' }}>
                    Showing {results.length === 0 ? '0' : `1–${results.length}`} of {results.length} · Page 1 of 1
                </p>}
            </section>
        </div>
    );
}
