/**
 * Workspace Discovery and Validation Routes
 */

const fs = require('fs');
const path = require('path');
const { ALLOWED_SANDBOX_ROOT } = require('../../config');
const { validateWorkspace, SecurityError } = require('../../security');

async function workspaceRoutes(fastify, options) {
  /**
   * GET /api/workspaces
   * Discovers authorized sandbox workspace directories.
   */
  fastify.get('/api/workspaces', async (req, reply) => {
    try {
      if (!fs.existsSync(ALLOWED_SANDBOX_ROOT)) {
        return {
          sandboxRoot: ALLOWED_SANDBOX_ROOT,
          workspaces: []
        };
      }

      const entries = fs.readdirSync(ALLOWED_SANDBOX_ROOT, { withFileTypes: true });
      const workspaces = [];

      for (const entry of entries) {
        if (!entry.isDirectory()) continue;

        const fullPath = path.join(ALLOWED_SANDBOX_ROOT, entry.name);
        try {
          // Validate using security module to ensure no junction escape
          const validated = validateWorkspace(fullPath);
          const hasGit = fs.existsSync(path.join(validated, '.git'));
          const pkgJsonPath = path.join(validated, 'package.json');
          const hasPackageJson = fs.existsSync(pkgJsonPath);

          let packageInfo = null;
          if (hasPackageJson) {
            try {
              const raw = fs.readFileSync(pkgJsonPath, 'utf8');
              const parsed = JSON.parse(raw);
              packageInfo = {
                name: parsed.name,
                version: parsed.version,
                scripts: parsed.scripts ? Object.keys(parsed.scripts) : []
              };
            } catch {}
          }

          workspaces.push({
            name: entry.name,
            path: validated,
            isGitRepo: hasGit,
            hasPackageJson,
            packageInfo
          });
        } catch {
          // Ignore invalid or unresolvable directories
        }
      }

      return {
        sandboxRoot: ALLOWED_SANDBOX_ROOT,
        workspaces
      };
    } catch (err) {
      reply.code(500).send({
        statusCode: 500,
        error: 'Internal Server Error',
        message: err.message
      });
    }
  });

  /**
   * POST /api/workspaces/validate
   * Validates arbitrary workspace path against sandbox security rules.
   */
  fastify.post('/api/workspaces/validate', async (req, reply) => {
    const { workspacePath } = req.body || {};
    if (!workspacePath) {
      reply.code(400).send({
        valid: false,
        error: 'Field "workspacePath" is required.',
        code: 'MISSING_WORKSPACE_PATH'
      });
      return;
    }

    try {
      const canonical = validateWorkspace(workspacePath);
      const isGit = fs.existsSync(path.join(canonical, '.git'));
      return {
        valid: true,
        canonicalPath: canonical,
        isGitRepo: isGit,
        name: path.basename(canonical)
      };
    } catch (err) {
      return {
        valid: false,
        error: err.message,
        code: err.code || 'VALIDATION_FAILED'
      };
    }
  });
}

module.exports = workspaceRoutes;
