import { index, route, type RouteConfig } from '@react-router/dev/routes'

export default [
  index('./routes/home.tsx'),
  route('containers', './routes/containers.tsx'),
  route('dashboard', './routes/dashboard.tsx'),
  route('containers/:equipmentId', './routes/container-detail.tsx'),
] satisfies RouteConfig
