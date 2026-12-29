import { Link } from 'react-router-dom';
import { Button } from '@mui/material';
import { PageTitle } from '../components/Basics';

export default function NotFound() {
  return (
    <>
      <PageTitle title="Page not found" note="Nothing lives at this address." />
      <Button variant="contained" component={Link} to="/">Go to the overview</Button>
    </>
  );
}
