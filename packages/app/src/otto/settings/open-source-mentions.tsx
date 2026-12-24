import { SettingsSection, SettingsCard, SettingsRow } from "@/components/settings";

/** Credit the renderers shipped with Otto using the copyright notices in vendor/. */
export function OpenSourceMentions() {
  return (
    <SettingsSection title="Open-source Mentions" testID="open-source-mentions">
      <SettingsCard>
        <SettingsRow
          label="Visualizer"
          hint="Agent Flow rendering engine · © 2025 Simon Patole · Apache License 2.0"
          links={[{ label: "Agent Flow", href: "https://github.com/patoles/agent-flow" }]}
        />
        <SettingsRow
          label="Architectural Views"
          hint="Archify · © 2026 tt-a1i (Archify), © 2025 Cocoon AI · MIT License"
          links={[{ label: "Archify", href: "https://github.com/tt-a1i/archify" }]}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
