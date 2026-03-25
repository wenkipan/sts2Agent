using Sts2Agent;
using MegaCrit.Sts2.Core.Map;
using System.Text.Json.Nodes;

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

static void AssertIntEqual(int actual, int expected, string message)
{
    if (actual != expected)
    {
        Console.Error.WriteLine(message);
        Console.Error.WriteLine($"Expected: {expected}");
        Console.Error.WriteLine($"Actual:   {actual}");
        Environment.Exit(1);
    }
}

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

AssertEqual(
    DecisionState.WaitKindAfterPhaseChange(new DecisionStateSnapshot("combat", "enemy", null)).ToString(),
    "DecisionReady",
    "Choose->combat transitions should wait for a decision-ready combat state, not just any combat state."
);

AssertEqual(
    DecisionState.WaitKindAfterPhaseChange(new DecisionStateSnapshot("choose", null, "reward")).ToString(),
    "Interactable",
    "Non-combat transitions should only wait until the new screen is interactable."
);

AssertEqual(
    AgentUiPolicy.GetInteractableWaitKind("treasure").ToString(),
    "Treasure",
    "Treasure transitions should wait until the treasure room is interactable."
);

AssertEqual(
    AgentUiPolicy.GetInteractableWaitKind("deck_upgrade").ToString(),
    "Overlay",
    "Deck upgrade transitions should wait for the overlay controls to become interactable."
);

AssertEqual(
    AgentUiPolicy.GetInteractableWaitKind("simple_card_select").ToString(),
    "Overlay",
    "Simple card select should be treated as an overlay interaction context."
);

AssertEqual(
    AgentUiPolicy.ToApiMapPointType(MapPointType.RestSite),
    "rest_site",
    "Map point types should use the same snake_case naming as choose contexts."
);

AssertEqual(
    AgentUiPolicy.ToApiMapPointType(MapPointType.Monster),
    "monster",
    "Simple map point names should remain lowercase in API output."
);

AssertFalse(
    AgentUiPolicy.RestChoiceResolved("choose", "rest_site", proceedVisible: false, proceedEnabled: false),
    "Rest actions should keep waiting while still in the rest_site context without an enabled proceed button."
);

AssertTrue(
    AgentUiPolicy.RestChoiceResolved("choose", "deck_upgrade", proceedVisible: false, proceedEnabled: false),
    "Choosing smith should be considered resolved once the flow leaves rest_site and enters the upgrade overlay."
);

AssertTrue(
    AgentUiPolicy.OverlaySelectionCompleted(overlayStillOpen: false),
    "Auto-closing overlay selections should complete immediately instead of probing disposed UI nodes."
);

AssertFalse(
    AgentUiPolicy.OverlaySelectionCompleted(overlayStillOpen: true),
    "Visible overlay selections should continue through the confirm flow."
);

var basePlayCardsSuccess = "{\"ok\":true,\"phase\":\"combat\",\"turn\":\"player\"}";

var interruptedPlayCardsSuccess = JsonNode.Parse(
    ActionRouter.AddPlayCardsSuccessMetadata(basePlayCardsSuccess, playedSteps: 2, interruptedBy: "overlay")
)!.AsObject();

AssertIntEqual(
    interruptedPlayCardsSuccess["played_steps"]!.GetValue<int>(),
    2,
    "Interrupted play_cards success responses should report how many steps ran before interruption."
);

AssertEqual(
    interruptedPlayCardsSuccess["interrupted_by"]!.GetValue<string>(),
    "overlay",
    "Interrupted play_cards success responses should report the interruption source."
);

var completePlayCardsSuccess = JsonNode.Parse(
    ActionRouter.AddPlayCardsSuccessMetadata(basePlayCardsSuccess, playedSteps: 3, interruptedBy: null)
)!.AsObject();

AssertIntEqual(
    completePlayCardsSuccess["played_steps"]!.GetValue<int>(),
    3,
    "Successful play_cards responses should always include played_steps."
);

AssertTrue(
    completePlayCardsSuccess["interrupted_by"] is null,
    "Non-interrupted play_cards success responses should omit interrupted_by."
);

var start = new MapPoint(1, -1) { PointType = MapPointType.Monster };
var left = new MapPoint(0, 0) { PointType = MapPointType.Monster };
var right = new MapPoint(1, 0) { PointType = MapPointType.Unknown };
var rest = new MapPoint(0, 1) { PointType = MapPointType.RestSite };
var elite = new MapPoint(1, 1) { PointType = MapPointType.Elite };
var boss = new MapPoint(1, 2) { PointType = MapPointType.Boss };

start.AddChildPoint(left);
start.AddChildPoint(right);
left.AddChildPoint(rest);
right.AddChildPoint(elite);
rest.AddChildPoint(boss);
elite.AddChildPoint(boss);

var grid = new MapPoint?[2, 2];
grid[0, 0] = left;
grid[1, 0] = right;
grid[0, 1] = rest;
grid[1, 1] = elite;

var map = new TestActMap(grid, start, boss, left, right);
var graph = MapGraphSerializer.Build(map, new[] { left.coord }, left.coord);

AssertIntEqual(graph.Width, 2, "Map graph should preserve grid width.");
AssertIntEqual(graph.Height, 2, "Map graph should preserve grid height.");
AssertIntEqual(graph.Start.Children.Count, 2, "Start node should include outgoing entry edges.");
AssertIntEqual(graph.StartCoords?.Count ?? 0, 2, "Start coords should list all entry nodes.");
AssertTrue(graph.Current is { Col: 0, Row: 0 }, "Current coord should be copied into map graph.");
AssertTrue(
    graph.Nodes.Any(n => n.Col == 0 && n.Row == 0 && n.Current && n.Visited && !n.Travelable),
    "Current node should be marked current+visited but not travelable."
);
AssertTrue(
    graph.Nodes.Any(n => n.Col == 0 && n.Row == 1 && n.Travelable && n.Type == "rest_site"),
    "Child nodes of the current node should be marked travelable."
);
AssertTrue(
    graph.Nodes.Any(n => n.Col == 1 && n.Row == 1 && !n.Travelable && n.Type == "elite"),
    "Nodes on other branches should not be marked travelable."
);

sealed class TestActMap : ActMap
{
    private readonly MapPoint?[,] _grid;

    public override MapPoint BossMapPoint { get; }

    public override MapPoint StartingMapPoint { get; }

    protected override MapPoint?[,] Grid => _grid;

    public TestActMap(MapPoint?[,] grid, MapPoint startingPoint, MapPoint bossPoint, params MapPoint[] startPoints)
    {
        _grid = grid;
        StartingMapPoint = startingPoint;
        BossMapPoint = bossPoint;
        foreach (var point in startPoints)
        {
            startMapPoints.Add(point);
        }
    }
}
