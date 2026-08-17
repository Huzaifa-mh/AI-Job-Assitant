import { useAuth } from '../../context/AuthContext';
import { AthenaProvider } from './AthenaProvider';
import AthenaButton from './AthenaButton';
import AthenaPanel from './AthenaPanel';

// Mounted inside AppLayout, which only ever renders behind the Protected
// route wrapper — so this never reaches public pages (login/register/landing).
// The isAuthenticated check is a second, explicit guard: no valid user + JWT
// pair, no widget, no RAG requests.
export default function AthenaWidget() {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) return null;

  return (
    <AthenaProvider>
      <AthenaButton />
      <AthenaPanel />
    </AthenaProvider>
  );
}
