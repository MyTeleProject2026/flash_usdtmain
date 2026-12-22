import express from "express";
import renderEnvAdminAuth from "../middleware/renderEnvAdminAuth.js";
import {
  listRenderEnvironmentVariables,
  setRenderEnvironmentVariable,
  deleteRenderEnvironmentVariable,
  RenderEnvironmentError
} from "../services/renderEnvironmentService.js";

const router = express.Router();
router.use(renderEnvAdminAuth);

router.get("/", async (_req, res) => {
  try {
    const variables = await listRenderEnvironmentVariables();
    return res.json({ service: "vexawallet-server", variables });
  } catch (error) {
    const status = error instanceof RenderEnvironmentError ? error.status : 502;
    return res.status(status).json({ message: error.message || "Unable to read Render environment variables" });
  }
});

router.put("/:key", async (req, res) => {
  try {
    const result = await setRenderEnvironmentVariable(req.params.key, req.body?.value);
    return res.json({ ...result, message: "Variable saved and a deploy was requested" });
  } catch (error) {
    const status = error instanceof RenderEnvironmentError ? error.status : 502;
    return res.status(status).json({ message: error.message || "Unable to update Render environment variable" });
  }
});

router.delete("/:key", async (req, res) => {
  try {
    const result = await deleteRenderEnvironmentVariable(req.params.key);
    return res.json({ ...result, message: "Variable deleted and a deploy was requested" });
  } catch (error) {
    const status = error instanceof RenderEnvironmentError ? error.status : 502;
    return res.status(status).json({ message: error.message || "Unable to delete Render environment variable" });
  }
});

export default router;
