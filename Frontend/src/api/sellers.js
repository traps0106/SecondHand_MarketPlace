import { authHeaders } from '../auth';
import { apiRequest } from './client';

// Seller profile: name, rating and latest reviews. Signed-in callers also get
// `contact` ({ email, phone }); anonymous visitors get contact: null.
export const getSeller = (id) => apiRequest(`/api/sellers/${encodeURIComponent(id)}`, { headers: authHeaders() });
