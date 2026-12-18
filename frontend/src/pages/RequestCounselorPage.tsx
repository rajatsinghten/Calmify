import { useLocation } from 'react-router-dom';
import SupportRequestFlow from './SupportRequestFlow';

export default function RequestCounselorPage() {
  const location = useLocation();
  return <SupportRequestFlow key={location.key} helperType="counselor" crisisRequest={location.state} />;
}
