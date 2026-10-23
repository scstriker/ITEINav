import { handleTeam, type TeamEnv } from './app'
export default { fetch: (request: Request, env: TeamEnv) => handleTeam(request, env) }
