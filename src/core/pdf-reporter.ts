import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { pathToFileURL } from "url";

/**
 * FIX #10: Secure Puppeteer configuration
 * FIXED: Running Puppeteer without sandbox (security risk)
 */
export const savePdfFromHtml = async (htmlPath: string, outputPath?: string): Promise<string> => {
  const finalPdf = outputPath || path.join(process.cwd(), "reports", "security-report.pdf");

  // Try to require puppeteer dynamically
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    let puppeteer: any;
    let usingCore = false;
    try {
      puppeteer = require("puppeteer");
    } catch (e) {
      // try puppeteer-core (no chromium download) — require executable path to be set
      try {
        puppeteer = require("puppeteer-core");
        usingCore = true;
      } catch (err) {
        throw new Error(
          "Puppeteer not available. Install 'puppeteer' or 'puppeteer-core' and ensure PUPPETEER_EXECUTABLE_PATH is set when using puppeteer-core",
        );
      }
    }

    // FIX: Only disable sandbox in Docker environments
    const isDocker = process.env.DOCKER_CONTAINER === "true" || fs.existsSync("/.dockerenv");

    const launchOptions: any = {
      headless: true,
      timeout: 30000,
      ignoreHTTPSErrors: false,
    };

    // Only disable sandbox if we're actually in Docker
    if (isDocker) {
      console.log("[Security] Running in Docker - disabling sandbox");
      launchOptions.args = ["--no-sandbox", "--disable-setuid-sandbox"];
    } else {
      // Run with sandbox enabled for security
      launchOptions.args = [];
    }

    // Use isolated temporary profile
    const tempDir = path.join(os.tmpdir(), `puppeteer-${Date.now()}`);
    launchOptions.userDataDir = tempDir;

    // Allow overriding executable path (required for puppeteer-core)
    if (process.env.PUPPETEER_EXECUTABLE_PATH) {
      launchOptions.executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
    } else if (usingCore && !launchOptions.executablePath) {
      // When using puppeteer-core, we require an executable path to be set
      throw new Error(
        "puppeteer-core detected but PUPPETEER_EXECUTABLE_PATH is not set. Set it to your Chrome/Chromium binary path.",
      );
    }

    const browser = await puppeteer.launch(launchOptions);

    try {
      const page = await browser.newPage();

      // Generated reports are static HTML; never execute report scripts.
      await page.setJavaScriptEnabled(false);
      await page.setBypassCSP(false);

      // FIX: Block external resources for security
      await page.setRequestInterception(true);

      const fileUrl = pathToFileURL(path.resolve(htmlPath)).href;

      page.on("request", (request: any) => {
        const url = request.url();

        // Only allow the HTML file itself
        if (url === fileUrl) {
          request.continue();
        } else {
          // Block every other resource, including local files, without logging its URL.
          console.log("[Security] Blocked unexpected report resource");
          request.abort();
        }
      });

      // Navigate with timeout
      await page.goto(fileUrl, {
        waitUntil: "networkidle0",
        timeout: 10000,
      });

      // Generate PDF
      await page.pdf({
        path: finalPdf,
        format: "A4",
        printBackground: true,
        margin: {
          top: "20px",
          right: "20px",
          bottom: "20px",
          left: "20px",
        },
      });

      return finalPdf;
    } finally {
      // Always close browser
      await browser.close();

      // Clean up temp directory
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch (err) {
        // Ignore cleanup errors
      }
    }
  } catch (err: any) {
    throw new Error(
      "Puppeteer not available or failed to generate PDF. Install 'puppeteer' with: npm install puppeteer --save-optional",
    );
  }
};
