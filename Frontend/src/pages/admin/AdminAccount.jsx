import { getCurrentUser } from '../../auth';
import PersonalDetails from '../account/PersonalDetails';
import Security from '../account/Security';

// An administrator's own settings in one place: name, two-step verification,
// password and (for non-root admins) closing the account. The /account pages
// redirect here for administrators.
export default function AdminAccount() {
    const user = getCurrentUser();

    return (
        <div className="narrow-page">
            <div className="page-heading">
                <h2>My account</h2>
                <p>
                    {user?.email} · {user?.isRoot ? 'Root administrator' : 'Administrator'}
                </p>
            </div>

            <PersonalDetails />

            <div className="card">
                <h2 className="card-title">Two-step verification <span className="pill">On</span></h2>
                <p className="card-subtitle">
                    Every sign-in needs your password and a 6-digit code from your authenticator app. Administrator
                    accounts can't turn this off.
                </p>
                <p className="field-hint">
                    {user?.isRoot
                        ? 'New phone or lost the app? On the server, run "npm run create-root-admin -- --reset-mfa" to set up a new authenticator.'
                        : 'New phone or lost the app? Ask the root administrator to remove your account and send you a new invitation.'}
                </p>
            </div>

            <Security admin />
        </div>
    );
}
