using System.Text.RegularExpressions;

namespace Sts2Agent;

internal static class AgentTextNormalizer
{
    private static readonly Regex BbCodeRegex = new(@"\[/?[a-zA-Z_]+\]", RegexOptions.Compiled);
    private static readonly Regex EnergyIconRegex = new(
        @"res:\/\/images\/packed\/sprite_fonts\/[a-z_]+_energy_icon\.png",
        RegexOptions.Compiled
    );
    private static readonly Regex StarIconRegex = new(
        @"res:\/\/images\/packed\/sprite_fonts\/star_icon\.png",
        RegexOptions.Compiled
    );

    internal static string Normalize(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return string.Empty;

        return StarIconRegex.Replace(
                EnergyIconRegex.Replace(
                    BbCodeRegex.Replace(raw, ""),
                    "[能量]"
                ),
                "[星]"
            )
            .Trim();
    }
}
