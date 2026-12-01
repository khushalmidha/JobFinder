import { lazy } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
const Dashboard = lazy(() => import('./Dashboard'));
const JobHunter = lazy(() => import('./JobHunter'));

export function Workspace({ area }) {
  const { state } = useLocation();
  return area === 'hiring' ? <JobHunter /> : <Dashboard key={state?.employer ? JSON.stringify([state.employer, state.jobUrl, state.role]) : 'all-contacts'} />;
}

export function LegacyWorkspaceLink({ path }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.delete('section');
  return <Navigate replace to={{ pathname:path, search:params.toString(), hash:location.hash }} />;
}
