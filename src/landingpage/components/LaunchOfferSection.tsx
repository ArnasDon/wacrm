"use client";

import React from "react";
import { CheckCircle2, Sparkles, ArrowRight, ShieldAlert } from "lucide-react";
import { BUSINESS_DETAILS } from "../constants";

interface LaunchOfferSectionProps {
  onClaimOffer?: () => void;
}

export const LaunchOfferSection: React.FC<LaunchOfferSectionProps> = ({ onClaimOffer }) => {
  const handleClaimClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (onClaimOffer) {
      e.preventDefault();
      onClaimOffer();
    } else {
      // Default: smooth scroll to demo-form with launch offer campaign hash
      const target = document.getElementById("demo-form");
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ behavior: "smooth" });
        // Trigger a custom event so the form can automatically pre-select the launch offer campaign
        window.dispatchEvent(new CustomEvent("select-launch-offer"));
      }
    }
  };

  const handleBookDemoClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const target = document.getElementById("demo-form");
    if (target) {
      e.preventDefault();
      target.scrollIntoView({ behavior: "smooth" });
    }
  };

  const benefits = [
    "One-time setup fee of ₹10,000 for the agreed setup scope.",
    "Application hosting on our server, subject to agreed service terms.",
    "No additional markup on Meta WhatsApp Business Platform messaging charges.",
    "No additional markup on OpenAI API usage charges.",
    "Pay applicable Meta messaging and OpenAI API usage charges separately.",
    "Centralized WhatsApp CRM workflows.",
  ];

  return (
    <section
      id="launch-offer"
      aria-labelledby="launch-offer-heading"
      className="py-20 bg-background border-y border-border relative overflow-hidden"
    >
      {/* Subtle background glow */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-primary/5 rounded-full blur-3xl pointer-events-none -z-10" />

      <div className="container mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-4xl mx-auto rounded-3xl border border-primary/30 bg-card/90 shadow-xl p-8 sm:p-12 backdrop-blur-sm">
          {/* Header & Badges */}
          <div className="text-center space-y-3">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 border border-primary/20 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-primary">
              <Sparkles className="h-3.5 w-3.5" />
              EXCLUSIVE LAUNCH OFFER
            </div>

            <h2
              id="launch-offer-heading"
              className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-foreground"
            >
              Launch Your WhatsApp CRM for Just ₹10,000
            </h2>

            {/* Price Badge & Availability */}
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
              <span className="inline-flex items-center px-4 py-1.5 rounded-xl bg-primary text-primary-foreground font-black text-lg tracking-wide shadow-sm">
                ₹10,000 — ONE-TIME SETUP FEE
              </span>
              <span className="inline-flex items-center text-xs font-semibold px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-400">
                For the first 10 customers only.
              </span>
            </div>

            <p className="mt-4 text-base sm:text-lg text-muted-foreground max-w-2xl mx-auto leading-relaxed">
              Get WARCM, your WhatsApp CRM platform, hosted on our server. Manage customer conversations, contacts, leads, and supported sales workflows in one place.
            </p>
          </div>

          {/* Benefits Grid */}
          <div className="mt-10 rounded-2xl border border-border/80 bg-muted/30 p-6 sm:p-8">
            <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground mb-4">
              What&apos;s Included in This Launch Setup:
            </h3>
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {benefits.map((benefit, idx) => (
                <li key={idx} className="flex items-start gap-3">
                  <CheckCircle2 className="h-5 w-5 text-primary shrink-0 mt-0.5" />
                  <span className="text-sm text-foreground/90 leading-snug">{benefit}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Action CTAs */}
          <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-4">
            <a
              href="#demo-form"
              onClick={handleClaimClick}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl text-base font-bold bg-[#25D366] text-white shadow-lg hover:bg-[#20ba59] h-12 px-8 transition-all hover:scale-[1.02] active:scale-[0.98]"
            >
              Claim the Launch Offer
              <ArrowRight className="h-4 w-4" />
            </a>

            <a
              href="#demo-form"
              onClick={handleBookDemoClick}
              className="w-full sm:w-auto inline-flex items-center justify-center rounded-xl text-base font-semibold border border-input bg-background shadow-xs hover:bg-accent hover:text-accent-foreground h-12 px-6 transition-all"
            >
              Book a Demo
            </a>
          </div>

          {/* Required Pricing Disclosure */}
          <div className="mt-8 pt-6 border-t border-border/70 flex items-start gap-2.5 text-xs text-muted-foreground leading-relaxed">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-muted-foreground/80" />
            <p>
              &ldquo;The ₹10,000 launch offer is a one-time setup fee for the agreed setup and onboarding scope. Meta WhatsApp Business Platform messaging charges and OpenAI API usage charges are additional and depend on actual usage and applicable provider pricing. Hosting, support, maintenance, and included features are subject to the agreed service terms. No additional markup is applied to Meta or OpenAI usage charges.&rdquo;
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
