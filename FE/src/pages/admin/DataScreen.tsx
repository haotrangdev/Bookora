import { Navigate, useParams } from 'react-router-dom';
import { ScreenPage } from './screen/ScreenPage';
import { useMe } from '../../hooks';
import { screens } from './screen/screens';

export default function DataScreen() {
  const { id } = useParams();
  const { data: me } = useMe();
  const screen = screens.find((s) => s.id === id);
  const permissions = me?.permissions ?? [];
  if (!me) return null;
  if (!screen || !permissions.includes(screen.perm)) return <Navigate to="/admin" replace />;
  return (
    <div className="screen">
      <h1 className="mb-2 text-xl font-bold">{screen.label}</h1>
      <ScreenPage key={screen.id} screen={screen} permissions={permissions} />
    </div>
  );
}
