# WhatsApp Demo Form Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Modify `DemoForm.tsx` to capture demo enquiries via the backend API and then immediately open a pre-filled WhatsApp chat with Flairtek sales (+91 99676 70060), providing fallback buttons and updated WhatsApp styling.

**Architecture:** Hybrid approach (Capture + WhatsApp redirect): form submission posts to `/api/landingpage/enquiry`, formats lead data into a WhatsApp pre-filled message, and opens `https://wa.me/...` in a new tab upon success, with explicit fallback handling.

**Tech Stack:** Next.js 16, React 19, TypeScript, Tailwind CSS, Lucide icons (or inline SVG).

**Spec:** `docs/superpowers/specs/2026-10-12-whatsapp-demo-form-integration-design.md`

## Global Constraints

- Match existing Tailwind CSS styling conventions and dark/light mode tokens (`bg-card`, `border-border`, `text-foreground`, etc.).
- Maintain TypeScript strict mode correctness without `any` regressions where possible.
- Ensure proper URL encoding (`encodeURIComponent`) for all pre-filled WhatsApp message parameters.

---

### Task 1: Update `DemoForm` component with WhatsApp redirect and styling

**Files:**
- Modify: `src/landingpage/components/DemoForm.tsx`
- Test: Manual verification / component inspection

**Interfaces:**
- Consumes: `BUSINESS_DETAILS` from `src/landingpage/constants.ts`
- Produces: Updated `DemoForm` component submitting to `/api/landingpage/enquiry` and launching WhatsApp chat.

- [x] **Step 1: Inspect `src/landingpage/components/DemoForm.tsx` current implementation**

Make sure we have all current imports and state structures in view.

- [x] **Step 2: Update `DemoForm.tsx` to handle WhatsApp redirect on success**

Modified `src/landingpage/components/DemoForm.tsx` with the required implementation.

```tsx
"use client";

import React, { useState } from "react";
import { BUSINESS_DETAILS } from "../constants";

export const DemoForm: React.FC = () => {
  const [formData, setFormData] = useState({
    fullName: "",
    businessName: "",
    workEmail: "",
    phone: "",
    teamSize: "",
    primaryRequirement: "",
    message: "",
  });

  const [status, setStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const [whatsappUrl, setWhatsappUrl] = useState("");

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
  };

  const generateWhatsAppUrl = (data: typeof formData) => {
    const text = `Hello Flairtek, I would like to request a live demo for WARCM.

• Name: ${data.fullName}
• Business: ${data.businessName}
• Email: ${data.workEmail}
• Phone: ${data.phone}
• Team Size: ${data.teamSize || "Not specified"}
• Requirement: ${data.primaryRequirement}
• Notes: ${data.message || "None"}`;

    return `${BUSINESS_DETAILS.whatsappUrl}?text=${encodeURIComponent(text)}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus("submitting");
    setErrorMessage("");

    try {
      const res = await fetch("/api/landingpage/enquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });

      if (res.ok) {
        const url = generateWhatsAppUrl(formData);
        setWhatsappUrl(url);
        setStatus("success");
        // Open WhatsApp in a new tab automatically
        window.open(url, "_blank", "noopener,noreferrer");
      } else {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || "Failed to submit demo request.");
      }
    } catch (err: any) {
      setStatus("error");
      setErrorMessage(err.message || "Something went wrong. Please try contacting via WhatsApp directly.");
      
      // Even if API fails, allow them to open WhatsApp with their entered data
      const fallbackUrl = generateWhatsAppUrl(formData);
      setWhatsappUrl(fallbackUrl);
    }
  };

  return (
    <section id="demo-form" className="py-20 bg-muted/20">
      <div className="container mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
        <div className="bg-card border border-border rounded-2xl p-8 shadow-sm">
          <div className="text-center mb-8">
            <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Request a Live Demo & Consultation
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Fill in your details below. We will save your request and instantly open a WhatsApp chat with our team.
            </p>
          </div>

          {status === "success" ? (
            <div className="rounded-lg bg-green-500/10 border border-green-500/20 p-6 text-center text-green-700 dark:text-green-300 space-y-4">
              <div>
                <h3 className="text-lg font-semibold">Thank you for reaching out!</h3>
                <p className="mt-2 text-sm">
                  Your request has been successfully submitted and WhatsApp has been opened for instant connection.
                </p>
              </div>
              {whatsappUrl && (
                <div>
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center rounded-lg text-sm font-semibold bg-[#25D366] text-white shadow hover:bg-[#20ba59] h-11 px-6 transition-all"
                  >
                    Open WhatsApp Chat Again
                  </a>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {status === "error" && (
                <div className="rounded-lg bg-destructive/10 border border-destructive/20 p-4 text-sm text-destructive space-y-2">
                  <p>{errorMessage}</p>
                  {whatsappUrl && (
                    <div>
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center text-xs font-semibold underline text-foreground hover:text-primary"
                      >
                        Click here to chat on WhatsApp directly with your entered details &rarr;
                      </a>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    name="fullName"
                    required
                    value={formData.fullName}
                    onChange={handleChange}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder="John Doe"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">
                    Business Name *
                  </label>
                  <input
                    type="text"
                    name="businessName"
                    required
                    value={formData.businessName}
                    onChange={handleChange}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder="Acme Corp"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">
                    Work Email *
                  </label>
                  <input
                    type="email"
                    name="workEmail"
                    required
                    value={formData.workEmail}
                    onChange={handleChange}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder="john@acme.com"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">
                    Phone / WhatsApp *
                  </label>
                  <input
                    type="tel"
                    name="phone"
                    required
                    value={formData.phone}
                    onChange={handleChange}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder="+91 99999 99999"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">
                    Team Size (optional)
                  </label>
                  <select
                    name="teamSize"
                    value={formData.teamSize}
                    onChange={handleChange}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">Select size</option>
                    <option value="1-5">1-5 members</option>
                    <option value="6-20">6-20 members</option>
                    <option value="21-50">21-50 members</option>
                    <option value="50+">50+ members</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">
                    Primary Requirement *
                  </label>
                  <input
                    type="text"
                    name="primaryRequirement"
                    required
                    value={formData.primaryRequirement}
                    onChange={handleChange}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder="e.g. Lead Management, Automation"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-foreground mb-1">
                  Message (optional)
                </label>
                <textarea
                  name="message"
                  rows={3}
                  value={formData.message}
                  onChange={handleChange}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  placeholder="Tell us about your sales workflows or current challenges..."
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={status === "submitting"}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg text-sm font-semibold bg-[#25D366] text-white shadow hover:bg-[#20ba59] h-11 px-6 transition-all disabled:opacity-50"
                >
                  <svg
                    className="w-5 h-5 fill-current"
                    viewBox="0 0 24 24"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2m.01 1.67c2.2 0 4.26.86 5.82 2.42a8.225 8.225 0 0 1 2.41 5.83c0 4.54-3.7 8.24-8.24 8.24-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.196 8.196 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.24-8.24m-3.53 4.29c-.19 0-.41.07-.63.31-.22.24-.84.82-.84 2s.86 2.32.98 2.48c.12.16 1.69 2.58 4.1 3.62.57.25 1.02.4 1.37.51.58.18 1.1.16 1.52.1.46-.07 1.41-.58 1.61-1.14.2-.56.2-1.04.14-1.14-.06-.1-.22-.16-.47-.28-.25-.13-1.41-.7-1.63-.78-.22-.08-.38-.13-.54.12-.16.25-.63.78-.77.94-.14.16-.28.18-.53.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.24-1.47-1.39-1.72-.15-.25-.02-.38.11-.5.11-.11.25-.29.38-.43.12-.15.17-.25.25-.42.08-.17.04-.32-.02-.45s-.54-1.31-.75-1.8z" />
                  </svg>
                  {status === "submitting" ? "Submitting..." : "Request Demo via WhatsApp"}
                </button>
              </div>

              <p className="text-xs text-muted-foreground text-center mt-2">
                We respect your privacy. No spam. Submitting opens a direct WhatsApp chat with our team.
              </p>
            </form>
          )}
        </div>
      </div>
    </section>
  );
};
```

- [x] **Step 3: Run type check and test suite to ensure compilation and correctness**

Ran: `npm run typecheck` and `npm test -- --run`
Result: PASS with 0 type errors and all tests passing (93 test files, 1056 tests).

- [ ] **Step 4: Commit the changes**

```bash
git add src/landingpage/components/DemoForm.tsx docs/superpowers/plans/
git commit -m "feat(landingpage): integrate WhatsApp chat redirect into demo request form

Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
---
