"use client";

import React, { useState, useEffect } from "react";
import { BUSINESS_DETAILS } from "../constants";
import { Sparkles } from "lucide-react";

export const DemoForm: React.FC = () => {
  const [formData, setFormData] = useState({
    fullName: "",
    businessName: "",
    workEmail: "",
    phone: "",
    teamSize: "",
    expectedMonthlyVolume: "",
    aiFeatures: "Not sure",
    primaryRequirement: "Launch Offer Setup & Onboarding",
    message: "",
    campaign: "WARCM Launch Offer",
  });

  const [status, setStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const [whatsappUrl, setWhatsappUrl] = useState("");

  // Listen for custom trigger to select the launch offer from CTA clicks
  useEffect(() => {
    const handleSelectLaunchOffer = () => {
      setFormData((prev) => ({
        ...prev,
        campaign: "WARCM Launch Offer",
        primaryRequirement: prev.primaryRequirement || "Launch Offer Setup & Onboarding",
      }));
    };

    window.addEventListener("select-launch-offer", handleSelectLaunchOffer);
    return () => window.removeEventListener("select-launch-offer", handleSelectLaunchOffer);
  }, []);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
  };

  const isLaunchOffer = formData.campaign === "WARCM Launch Offer";

  const generateWhatsAppUrl = (data: typeof formData) => {
    const text = isLaunchOffer
      ? `Hello Flairtek, I would like to claim the ₹10,000 Launch Offer for WARCM.

• Name: ${data.fullName}
• Business: ${data.businessName}
• Email: ${data.workEmail}
• Phone: ${data.phone}
• Expected Monthly Volume: ${data.expectedMonthlyVolume || "Not specified"}
• AI Features Required: ${data.aiFeatures}
• Requirement: ${data.primaryRequirement}
• Campaign: ${data.campaign}
• Notes: ${data.message || "None"}`
      : `Hello Flairtek, I would like to request a live demo for WARCM.

• Name: ${data.fullName}
• Business: ${data.businessName}
• Email: ${data.workEmail}
• Phone: ${data.phone}
• Team Size: ${data.teamSize || "Not specified"}
• Expected Monthly Volume: ${data.expectedMonthlyVolume || "Not specified"}
• AI Features: ${data.aiFeatures}
• Requirement: ${data.primaryRequirement}
• Notes: ${data.message || "None"}`;

    return `${BUSINESS_DETAILS.whatsappUrl}?text=${encodeURIComponent(text)}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Client-side validation
    if (!formData.fullName.trim() || !formData.businessName.trim() || !formData.workEmail.trim() || !formData.phone.trim() || !formData.primaryRequirement.trim()) {
      setStatus("error");
      setErrorMessage("Please fill in all required fields (Name, Business Name, Work Email, Phone, and Primary Requirement).");
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(formData.workEmail.trim())) {
      setStatus("error");
      setErrorMessage("Please enter a valid work email address.");
      return;
    }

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
        throw new Error(data.message || "Failed to submit enquiry request.");
      }
    } catch (err: unknown) {
      const errMessage = err instanceof Error ? err.message : "Something went wrong. Please try contacting via WhatsApp directly.";
      setStatus("error");
      setErrorMessage(errMessage);

      // Even if API fails, allow them to open WhatsApp with their entered data
      const fallbackUrl = generateWhatsAppUrl(formData);
      setWhatsappUrl(fallbackUrl);
    }
  };

  return (
    <section id="demo-form" className="py-20 bg-muted/20">
      <div className="container mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
        <div className="bg-card border border-border rounded-2xl p-6 sm:p-10 shadow-sm">
          {/* Header */}
          <div className="text-center mb-8 space-y-2">
            {isLaunchOffer ? (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 border border-primary/20 px-3 py-1 text-xs font-bold text-primary">
                <Sparkles className="h-3.5 w-3.5" />
                ₹10,000 Launch Offer Enquiry
              </div>
            ) : (
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Live Walkthrough
              </span>
            )}
            <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {isLaunchOffer ? "Claim the WARCM Launch Offer" : "Request a Live Demo & Consultation"}
            </h2>
            <p className="text-sm text-muted-foreground max-w-lg mx-auto">
              Fill in your details below. We will record your enquiry and open an immediate WhatsApp chat with our team.
            </p>
          </div>

          {status === "success" ? (
            <div className="rounded-xl bg-green-500/10 border border-green-500/20 p-6 text-center text-green-700 dark:text-green-300 space-y-4">
              <div>
                <h3 className="text-lg font-bold">Thank you for reaching out!</h3>
                <p className="mt-2 text-sm text-foreground/80">
                  Your enquiry has been successfully registered and WhatsApp has been launched to connect with our team.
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

              {/* Row 1: Full Name & Business Name */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">
                    Full Name <span className="text-destructive">*</span>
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
                    Business Name <span className="text-destructive">*</span>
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

              {/* Row 2: Work Email & Phone / WhatsApp */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">
                    Work Email <span className="text-destructive">*</span>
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
                    WhatsApp Number with Country Code <span className="text-destructive">*</span>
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

              {/* Row 3: Expected Monthly Volume & AI Features */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">
                    Expected Monthly WhatsApp Messaging Volume <span className="text-xs text-muted-foreground font-normal">(optional)</span>
                  </label>
                  <input
                    type="text"
                    name="expectedMonthlyVolume"
                    value={formData.expectedMonthlyVolume}
                    onChange={handleChange}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder="e.g. 5,000 - 25,000 msgs"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">
                    AI Features Required?
                  </label>
                  <select
                    name="aiFeatures"
                    value={formData.aiFeatures}
                    onChange={handleChange}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="Yes">Yes — AI Auto-reply & Assistant</option>
                    <option value="No">No — Team / Agent Inbox Only</option>
                    <option value="Not sure">Not sure / Need consultation</option>
                  </select>
                </div>
              </div>

              {/* Row 4: Primary Requirement */}
              <div>
                <label className="block text-sm font-medium text-foreground mb-1">
                  Primary Requirement <span className="text-destructive">*</span>
                </label>
                <input
                  type="text"
                  name="primaryRequirement"
                  required
                  value={formData.primaryRequirement}
                  onChange={handleChange}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  placeholder="e.g. ₹10,000 Launch Offer, Lead Pipelines, AI Assistant"
                />
              </div>

              {/* Row 5: Notes / Message */}
              <div>
                <label className="block text-sm font-medium text-foreground mb-1">
                  Message / Special Notes <span className="text-xs text-muted-foreground font-normal">(optional)</span>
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

              {/* Submit CTA */}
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
                  {status === "submitting"
                    ? "Submitting..."
                    : isLaunchOffer
                    ? "Claim Launch Offer via WhatsApp"
                    : "Request Demo via WhatsApp"}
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
