import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { visits } from '../analytics/events'

// Counts a visit to each page opened, including moves made inside the app.
export default function VisitLog() {
  const { pathname } = useLocation()
  useEffect(() => { visits.page(pathname) }, [pathname])
  return null
}
