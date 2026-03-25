using System.Collections.Generic;
using System.Linq;
using MegaCrit.Sts2.Core.Map;

namespace Sts2Agent;

internal static class MapGraphSerializer
{
    internal sealed record MapGraphCoord(int Col, int Row);

    internal sealed record MapGraphNode(
        int Col,
        int Row,
        string Type,
        IReadOnlyList<MapGraphCoord> Children,
        bool Visited = false,
        bool Current = false,
        bool Travelable = false
    );

    internal sealed record MapGraph(
        int Width,
        int Height,
        MapGraphCoord? Current,
        MapGraphNode Start,
        MapGraphNode Boss,
        MapGraphNode? SecondBoss,
        IReadOnlyList<MapGraphCoord>? StartCoords,
        IReadOnlyList<MapGraphNode> Nodes
    );

    public static MapGraph Build(ActMap map, IEnumerable<MapCoord> visitedCoords, MapCoord? currentCoord)
    {
        var visited = new HashSet<MapCoord>(visitedCoords ?? Enumerable.Empty<MapCoord>());
        var travelable = BuildTravelableSet(map, visited, currentCoord);

        var nodes = map.GetAllMapPoints()
            .Select(point => BuildNode(point, visited, currentCoord, travelable))
            .OrderBy(node => node.Row)
            .ThenBy(node => node.Col)
            .ToList();

        List<MapGraphCoord>? startCoords = null;
        if (map.startMapPoints.Count > 0)
        {
            startCoords = map.startMapPoints
                .Select(point => ToCoord(point.coord))
                .OrderBy(coord => coord.Row)
                .ThenBy(coord => coord.Col)
                .ToList();
        }

        return new MapGraph(
            map.GetColumnCount(),
            map.GetRowCount(),
            currentCoord.HasValue ? ToCoord(currentCoord.Value) : null,
            BuildNode(map.StartingMapPoint, visited, currentCoord, travelable),
            BuildNode(map.BossMapPoint, visited, currentCoord, travelable),
            map.SecondBossMapPoint != null ? BuildNode(map.SecondBossMapPoint, visited, currentCoord, travelable) : null,
            startCoords,
            nodes
        );
    }

    private static HashSet<MapCoord> BuildTravelableSet(ActMap map, HashSet<MapCoord> visited, MapCoord? currentCoord)
    {
        var travelable = new HashSet<MapCoord>();

        if (currentCoord.HasValue)
        {
            var currentPoint = map.GetPoint(currentCoord.Value);
            if (currentPoint != null)
            {
                foreach (var child in currentPoint.Children)
                {
                    travelable.Add(child.coord);
                }
            }
        }
        else if (visited.Count == 0)
        {
            travelable.Add(map.StartingMapPoint.coord);
        }

        return travelable;
    }

    private static MapGraphNode BuildNode(
        MapPoint point,
        HashSet<MapCoord> visited,
        MapCoord? currentCoord,
        HashSet<MapCoord> travelable
    )
    {
        var coord = point.coord;
        return new MapGraphNode(
            coord.col,
            coord.row,
            ToTypeName(point.PointType),
            point.Children
                .Select(child => ToCoord(child.coord))
                .OrderBy(child => child.Row)
                .ThenBy(child => child.Col)
                .ToList(),
            visited.Contains(coord),
            currentCoord.HasValue && currentCoord.Value.Equals(coord),
            travelable.Contains(coord)
        );
    }

    private static MapGraphCoord ToCoord(MapCoord coord) => new(coord.col, coord.row);

    private static string ToTypeName(MapPointType type)
    {
        return type switch
        {
            MapPointType.RestSite => "rest_site",
            MapPointType.Unassigned => "unassigned",
            MapPointType.Unknown => "unknown",
            MapPointType.Shop => "shop",
            MapPointType.Treasure => "treasure",
            MapPointType.Monster => "monster",
            MapPointType.Elite => "elite",
            MapPointType.Boss => "boss",
            MapPointType.Ancient => "ancient",
            _ => type.ToString().ToLowerInvariant()
        };
    }
}
