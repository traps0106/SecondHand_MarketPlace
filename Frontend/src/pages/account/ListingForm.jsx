import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { createListing, getMyListing, updateListing } from '../../api/seller';
import useMeta from '../../hooks/useMeta';
import { formatAmount, formatBHD, isSoldOut } from '../../utils/format';
import BackButton from '../../components/BackButton';
import { percent, sellerReceives } from '../../utils/fees';

const EMPTY = {
    name: '', category: '', make: '', model: '', year: '',
    condition: '', price: '', quantity: '1', partNumber: '', description: '',
};

const PRICE_PATTERN = /^\d+(\.\d{1,3})?$/;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// Mirrors the server rules for instant feedback. The server stays the
// authority: its field errors are shown the same way.
function validate(v, limits, image) {
    const e = {};
    if (image && !IMAGE_TYPES.includes(image.type)) e.image = 'Choose a JPEG, PNG or WebP file';
    else if (image && image.size > limits.imageMaxBytes) e.image = `Image must be ${limits.imageMaxBytes / (1024 * 1024)} MB or smaller`;
    if (!v.name.trim()) e.name = 'Part name is required';
    if (!v.category) e.category = 'Select a category';
    if (!v.make.trim()) e.make = 'Vehicle make is required';
    if (!v.model.trim()) e.model = 'Vehicle model is required';
    const year = Number(v.year);
    if (!Number.isInteger(year) || year < limits.minYear || year > limits.maxYear) {
        e.year = `Enter a year between ${limits.minYear} and ${limits.maxYear}`;
    }
    if (!v.condition) e.condition = 'Select a condition';
    if (!PRICE_PATTERN.test(v.price) || Number(v.price) <= 0) e.price = 'Enter a price with up to 3 decimal places';
    if (!/^\d+$/.test(v.quantity) || Number(v.quantity) < 1) e.quantity = 'Enter a whole number of 1 or more';
    return e;
}

const toFormValues = (listing) => ({
    name: listing.name,
    category: listing.category,
    make: listing.make,
    model: listing.model,
    year: String(listing.year),
    condition: listing.condition,
    price: formatAmount(listing.price),
    quantity: String(listing.quantity),
    partNumber: listing.partNumber,
    description: listing.description,
});

// Form values -> API payload (numbers where the API expects them).
const toPayload = (v) => ({
    ...v,
    year: Number(v.year),
    quantity: Number(v.quantity),
});

// Shared by "Create listing" and "Edit listing" (mode="edit" loads :id).
export default function ListingForm({ mode = 'create' }) {
    const navigate = useNavigate();
    const { id } = useParams();
    const isEdit = mode === 'edit';
    const { meta, error: metaError } = useMeta();

    const [values, setValues] = useState(EMPTY);
    const [original, setOriginal] = useState(null);
    const [image, setImage] = useState(null); // newly chosen file
    const [preview, setPreview] = useState(''); // local URL for that file
    const [currentImage, setCurrentImage] = useState(''); // URL already saved
    const [loadState, setLoadState] = useState(isEdit ? 'loading' : 'ready'); // loading | ready | missing | error
    const [errors, setErrors] = useState({});
    const [formError, setFormError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (!isEdit) return undefined;
        let cancelled = false;
        getMyListing(id)
            .then((listing) => {
                if (cancelled) return;
                if (isSoldOut(listing)) return setLoadState('sold');
                const formValues = toFormValues(listing);
                setValues(formValues);
                setOriginal(formValues);
                setCurrentImage(listing.imageUrl);
                setLoadState('ready');
            })
            .catch((e) => {
                if (cancelled) return;
                setLoadState(e.status === 404 || e.status === 400 ? 'missing' : 'error');
                setFormError(e.message);
            });
        return () => { cancelled = true; };
    }, [id, isEdit]);

    const set = (field) => (e) => setValues((v) => ({ ...v, [field]: e.target.value }));
    // Frees the preview URL when it is replaced or the page closes.
    useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

    const chooseImage = (e) => {
        const file = e.target.files[0] ?? null;
        setImage(file);
        setPreview(file ? URL.createObjectURL(file) : '');
    };

    const errorCount = Object.keys(errors).length;

    const focusSummary = () => requestAnimationFrame(() => document.getElementById('form-error-summary')?.focus());

    const handleSubmit = async (e) => {
        e.preventDefault();
        setFormError('');
        const found = validate(values, meta.limits, image);
        setErrors(found);
        if (Object.keys(found).length) return focusSummary();

        const payload = toPayload(values);
        setSubmitting(true);
        try {
            if (isEdit) {
                // PATCH only what changed, so a stock-only edit stays live.
                const changes = Object.fromEntries(
                    Object.entries(payload).filter(([field]) => values[field] !== original[field]),
                );
                if (Object.keys(changes).length || image) await updateListing(id, changes, image);
                navigate('/account/listings', { state: { result: 'updated' }, replace: true });
            } else {
                await createListing(payload, image);
                navigate('/account/listings', { state: { result: 'created' }, replace: true });
            }
        } catch (err) {
            setErrors(err.details ?? {});
            setFormError(err.message);
            focusSummary();
        } finally {
            setSubmitting(false);
        }
    };

    if (metaError) return <div className="banner banner-error" role="alert">⚠ {metaError}. Make sure the backend is running.</div>;
    if (loadState === 'missing') {
        return (
            <div className="card">
                <h2 className="card-title">Listing not found</h2>
                <p>This listing does not exist or belongs to another seller.</p>
                <Link to="/account/listings" className="btn-secondary btn-link">Back to my listings</Link>
            </div>
        );
    }
    if (loadState === 'sold') {
        return (
            <div className="card">
                <h2 className="card-title">This part has been sold</h2>
                <p>Every unit of this listing has been bought, so it can no longer be edited. You can find the sale under Sold items.</p>
                <Link to="/account/listings" className="btn-secondary btn-link">Back to my listings</Link>
            </div>
        );
    }
    if (loadState === 'error') return <div className="banner banner-error" role="alert">⚠ {formError}</div>;
    if (!meta || loadState === 'loading') return <p>Loading…</p>;

    const { limits } = meta;

    // Renders a labelled field with hint + error wiring.
    const field = (name, label, input, { hint, required = true } = {}) => (
        <div className="form-group">
            <label htmlFor={`f-${name}`}>
                {label} {required && <span className="required-mark" aria-hidden="true">*</span>}
            </label>
            {input}
            {hint && <p className="listing-meta" id={`f-${name}-hint`}>{hint}</p>}
            {errors[name] && <p className="field-error" id={`f-${name}-error`}>⚠ {errors[name]}</p>}
        </div>
    );

    const props = (name, { hint = false, required = true } = {}) => ({
        id: `f-${name}`,
        className: 'form-input',
        value: values[name],
        onChange: set(name),
        required,
        'aria-invalid': errors[name] ? 'true' : undefined,
        'aria-describedby': [hint ? `f-${name}-hint` : null, errors[name] ? `f-${name}-error` : null].filter(Boolean).join(' ') || undefined,
    });

    return (
        <div>
            <BackButton to="/account/listings" label="Back to my listings" />
            <div className="page-heading">
                <h2>{isEdit ? `Edit listing · ${original?.name}` : 'Create listing'}</h2>
                <p>
                    {isEdit
                        ? 'Update details, price or stock for your own listing. Changes other than stock are re-reviewed by an administrator.'
                        : 'Add a secondhand car part. It is submitted for moderation before it appears in Browse.'}
                </p>
            </div>

            {(errorCount > 0 || formError) && (
                <div id="form-error-summary" className="banner banner-error" role="alert" tabIndex={-1}>
                    ⚠ {errorCount > 0
                        ? `Please fix the ${errorCount} ${errorCount === 1 ? 'field' : 'fields'} below before continuing.`
                        : formError}
                </div>
            )}

            <form className="card" onSubmit={handleSubmit} noValidate>
                <h3 className="card-title">Listing details</h3>
                <p className="card-subtitle">
                    Fields marked * are required. Your listing is reviewed by an administrator before it appears in Browse.
                </p>

                <div className="form-grid">
                    {field('name', 'Part name',
                        <input type="text" placeholder="e.g. Toyota Corolla alternator" maxLength={limits.nameMaxLength} {...props('name')} />)}
                    {field('category', 'Category',
                        <select {...props('category')}>
                            <option value="">Select a category</option>
                            {meta.categories.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>)}
                    {field('make', 'Vehicle make',
                        <input type="text" placeholder="e.g. Toyota" maxLength={limits.vehicleFieldMaxLength} {...props('make')} />)}
                    {field('model', 'Vehicle model',
                        <input type="text" placeholder="e.g. Corolla" maxLength={limits.vehicleFieldMaxLength} {...props('model')} />)}
                    {field('year', 'Vehicle year',
                        <input type="text" inputMode="numeric" placeholder="e.g. 2016" {...props('year', { hint: true })} />,
                        { hint: `${limits.minYear}–${limits.maxYear}` })}
                    {field('condition', 'Condition',
                        <select {...props('condition')}>
                            <option value="">Select a condition</option>
                            {meta.conditions.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>)}
                    {field('price', `Price (${meta.currency.code})`,
                        <input type="text" inputMode="decimal" placeholder="0.000" {...props('price', { hint: true })} />,
                        { hint: Number(values.price) > 0 && meta.sellerCommissionRate
                            ? `Up to ${meta.currency.decimals} decimal places · you receive ${formatBHD(sellerReceives(Number(values.price), meta.sellerCommissionRate))} per item after Parts Market's ${percent(meta.sellerCommissionRate)} commission`
                            : `Up to ${meta.currency.decimals} decimal places · Parts Market keeps a ${percent(meta.sellerCommissionRate ?? 0)} commission on each sale` })}
                    {field('quantity', 'Stock quantity',
                        <input type="text" inputMode="numeric" placeholder="1" {...props('quantity', { hint: true })} />,
                        { hint: 'Whole number, 1 or more' })}
                    {field('partNumber', 'Part number',
                        <input type="text" placeholder="e.g. 27060-0T020" maxLength={limits.partNumberMaxLength} {...props('partNumber', { required: false })} />,
                        { required: false })}
                </div>

                {field('description', 'Description',
                    <textarea rows={4} placeholder="Describe the part, its condition and any wear." maxLength={limits.descriptionMaxLength} {...props('description', { required: false })} />,
                    { required: false })}

                {field('image', 'Photo',
                    <>
                        {(preview || currentImage) && (
                            <img className="listing-image-preview" src={preview || currentImage} alt={preview ? 'Selected photo' : 'Current photo'} />
                        )}
                        <input id="f-image" type="file" className="form-input" accept={IMAGE_TYPES.join(',')} onChange={chooseImage}
                            aria-invalid={errors.image ? 'true' : undefined}
                            aria-describedby={errors.image ? 'f-image-hint f-image-error' : 'f-image-hint'} />
                    </>,
                    {
                        required: false,
                        hint: `JPEG, PNG or WebP, up to ${limits.imageMaxBytes / (1024 * 1024)} MB.${currentImage ? ' Choosing a file replaces the current photo.' : ''}`,
                    })}

                <div className="delete-actions">
                    <button type="submit" className="btn-primary" disabled={submitting}>
                        {submitting ? 'Saving…' : isEdit ? 'Save changes' : 'Submit for review'}
                    </button>
                    <button type="button" className="btn-secondary" onClick={() => navigate('/account/listings')} disabled={submitting}>
                        Cancel
                    </button>
                </div>
            </form>
        </div>
    );
}
