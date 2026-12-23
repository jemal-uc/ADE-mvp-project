/**
 * Workspace Discovery, Multi-Root Authorization & Validation Routes (Phase 10.9.1)
 */

const fs = require('fs');
const path = require('path');
const { ALLOWED_SANDBOX_ROOT } = require('../../config');
const {
  validateWorkspace,
  defaultWorkspaceRegistry,
  SecurityError
} = require('../../security');

async function workspaceRoutes(fastify, options) {
  /**
   * GET /api/workspaces/roots
   * Lists all authorized workspace roots.
   */
  fastify.get('/api/workspaces/roots', async (req, reply) => {
    try {
      const roots = defaultWorkspaceRegistry.listRoots(true);
      const defaultRoot = defaultWorkspaceRegistry.getDefaultRoot();

      // Enumerate sub-workspaces for each active root
      const enrichedRoots = roots.map((r) => {
        let workspaceCount = 0;
        let exists = false;
        try {
          if (fs.existsSync(r.canonicalPath)) {
            exists = true;
            const entries = fs.readdirSync(r.canonicalPath, { withFileTypes: true });
            workspaceCount = entries.filter(e => e.isDirectory()).length;
          }
        } catch {}

        return {
          ...r,
          exists,
          workspaceCount
        };
      });

      return {
        success: true,
        defaultRootId: defaultRoot ? defaultRoot.id : null,
        roots: enrichedRoots
      };
    } catch (err) {
      reply.code(500).send({
        success: false,
        statusCode: 500,
        error: 'Internal Server Error',
        message: err.message
      });
    }
  });

  /**
   * POST /api/workspaces/roots
   * Authorizes a new workspace root.
   */
  fastify.post('/api/workspaces/roots', async (req, reply) => {
    const { path: rootPath, name, isDefault } = req.body || {};

    if (!rootPath || typeof rootPath !== 'string' || !rootPath.trim()) {
      reply.code(400).send({
        success: false,
        statusCode: 400,
        error: 'Bad Request',
        code: 'MISSING_ROOT_PATH',
        message: 'Field "path" is required and must be a valid directory path.'
      });
      return;
    }

    try {
      const authorized = defaultWorkspaceRegistry.addRoot({
        path: rootPath.trim(),
        name: name ? name.trim() : undefined,
        isDefault: Boolean(isDefault)
      });

      return {
        success: true,
        root: authorized,
        message: `Workspace root "${authorized.name}" successfully authorized.`
      };
    } catch (err) {
      const statusCode = err instanceof SecurityError ? 400 : 500;
      reply.code(statusCode).send({
        success: false,
        statusCode,
        code: err.code || 'AUTHORIZATION_FAILED',
        error: err.name || 'Authorization Error',
        message: err.message
      });
    }
  });

  /**
   * DELETE /api/workspaces/roots/:id
   * Revokes or deletes an authorized workspace root.
   */
  fastify.delete('/api/workspaces/roots/:id', async (req, reply) => {
    const { id } = req.params;

    try {
      defaultWorkspaceRegistry.removeRoot(id);
      return {
        success: true,
        message: `Workspace root "${id}" authorization revoked.`
      };
    } catch (err) {
      let statusCode = 400;
      if (err.code === 'ACTIVE_TASKS_IN_ROOT') statusCode = 409;
      if (err.code === 'ROOT_NOT_FOUND') statusCode = 404;

      reply.code(statusCode).send({
        success: false,
        statusCode,
        code: err.code || 'REVOCATION_FAILED',
        error: err.name || 'Revocation Error',
        message: err.message
      });
    }
  });

  /**
   * POST /api/workspaces/roots/:id/default
   * Sets the designated default workspace root.
   */
  fastify.post('/api/workspaces/roots/:id/default', async (req, reply) => {
    const { id } = req.params;

    try {
      const updated = defaultWorkspaceRegistry.setDefaultRoot(id);
      return {
        success: true,
        root: updated,
        message: `Workspace root "${updated.name}" is now the default workspace root.`
      };
    } catch (err) {
      const statusCode = err.code === 'ROOT_NOT_FOUND' ? 404 : 400;
      reply.code(statusCode).send({
        success: false,
        statusCode,
        code: err.code || 'DEFAULT_UPDATE_FAILED',
        error: err.name || 'Update Error',
        message: err.message
      });
    }
  });

  /**
   * GET /api/workspaces
   * Discovers authorized workspace directories across all or specific active roots.
   */
  fastify.get('/api/workspaces', async (req, reply) => {
    const { rootId } = req.query || {};

    try {
      const allRoots = defaultWorkspaceRegistry.listRoots(false);
      const defaultRoot = defaultWorkspaceRegistry.getDefaultRoot();

      let targetRoots = allRoots;
      if (rootId) {
        const found = allRoots.find(r => r.id === rootId);
        if (found) targetRoots = [found];
      }

      const workspaces = [];

      for (const currentRoot of targetRoots) {
        const rootPath = currentRoot.canonicalPath;
        if (!fs.existsSync(rootPath)) continue;

        try {
          const entries = fs.readdirSync(rootPath, { withFileTypes: true });

          for (const entry of entries) {
            if (!entry.isDirectory()) continue;

            const fullPath = path.join(rootPath, entry.name);
            try {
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
                rootId: currentRoot.id,
                rootName: currentRoot.name,
                isGitRepo: hasGit,
                hasPackageJson,
                packageInfo
              });
            } catch {
              // Ignore invalid or unresolvable directories
            }
          }
        } catch {}
      }

      return {
        sandboxRoot: defaultRoot ? defaultRoot.canonicalPath : ALLOWED_SANDBOX_ROOT,
        defaultRootId: defaultRoot ? defaultRoot.id : null,
        roots: allRoots,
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
   * Validates arbitrary candidate workspace path against all authorized roots.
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
      const inspection = defaultWorkspaceRegistry.checkCandidatePath(workspacePath);
      return inspection;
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
