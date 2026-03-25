using Sts2Agent;

static void AssertEqual(string actual, string expected, string message)
{
    if (!string.Equals(actual, expected, StringComparison.Ordinal))
    {
        Console.Error.WriteLine(message);
        Console.Error.WriteLine($"Expected: {expected}");
        Console.Error.WriteLine($"Actual:   {actual}");
        Environment.Exit(1);
    }
}

static void AssertTrue(bool condition, string message)
{
    if (!condition)
    {
        Console.Error.WriteLine(message);
        Environment.Exit(1);
    }
}

static void AssertFalse(bool condition, string message) => AssertTrue(!condition, message);

var energyIcons = "res://images/packed/sprite_fonts/ironclad_energy_icon.png";
var raw = $"失去3点生命。获得{energyIcons}{energyIcons}{energyIcons}。";
var normalized = AgentTextNormalizer.Normalize(raw);

AssertEqual(
    normalized,
    "失去3点生命。获得[能量][能量][能量]。",
    "StateReader text normalization should replace raw energy icon asset paths with agent-readable markers."
);

AssertFalse(
    DecisionState.IsDecisionReady(new DecisionStateSnapshot("combat", "enemy", null)),
    "Combat enemy turn should not be decision-ready."
);

AssertTrue(
    DecisionState.IsDecisionReady(new DecisionStateSnapshot("combat", "player", null)),
    "Combat player turn should be decision-ready."
);

AssertTrue(
    DecisionState.IsDecisionReady(new DecisionStateSnapshot("choose", null, "reward")),
    "Choose/reward should be decision-ready."
);

AssertTrue(
    DecisionState.IsDecisionReady(new DecisionStateSnapshot("game_over", null, null)),
    "Game over should be decision-ready."
);
