#include <iostream>
#include <vector>
#include <queue>
#include <climits>
#include <fstream>

#define DEBUG_BOARD

using namespace std;

constexpr int INVALID_IDX = -1;
constexpr int HEIGHT = 11;
constexpr int WIDTH = 13;
constexpr int DIRS_COUNT = 4;
constexpr int PLAYER_TYPE = 0;
constexpr int BOMB_TYPE = 1;
constexpr int ITEM_TYPE = 2;

constexpr char EMPTY = '.';
constexpr char WALL = 'X';
constexpr char EMPTY_BOX = '0';
constexpr char BOMB_BOX = '1';
constexpr char RANGE_BOX = '2';
constexpr char BOMB = '*';
constexpr char ENEMY_BOMB_TARGET = '&';

static const string INPUT_FILE_NAME = "input.txt";
static const string OUTPUT_FILE_NAME = "output.txt";

struct Pos {
    int rowIdx = INVALID_IDX;
    int colIdx = INVALID_IDX;

    bool isValid() const {
        return
            rowIdx >= 0 && rowIdx < HEIGHT &&
            colIdx >= 0 && colIdx < WIDTH;
    }

    Pos& operator+=(const Pos& rhs) {
        rowIdx += rhs.rowIdx;
        colIdx += rhs.colIdx;
        return *this;
    }
};

Pos operator+(const Pos& a, const Pos& b) {
    return Pos{ a.rowIdx + b.rowIdx, a.colIdx + b.colIdx };
}

bool operator==(const Pos& a, const Pos& b) {
    return a.rowIdx == b.rowIdx && a.colIdx == b.colIdx;
}

constexpr Pos DIR_CHANGE[DIRS_COUNT]{
    Pos{ -1,  0 }, // NORTH
    Pos{  0,  1 }, // EAST
    Pos{  1,  0 }, // SOUTH
    Pos{  0, -1 }  // WEST
};

int manhattanDistance(const Pos& a, const Pos& b) {
    return abs(a.rowIdx - b.rowIdx) + abs(a.colIdx - b.colIdx);
}

struct Cell {
    Pos parent;
    Pos child;
    int depth = -1;
    char cellChar;
    bool FLAG_ASTAR_VISITED = false;
    bool FLAG_ASTAR_IN_FRONTIER = false;
    bool FLAG_ASTAR_ON_SHORTEST_PATH = false;
};

struct FrontierElement {
    FrontierElement(Pos pos, int heuristicValue) : pos(pos), heuristicValue(heuristicValue) {}

    Pos pos;
    int heuristicValue;

    bool operator<(const FrontierElement& other) const {
        return heuristicValue > other.heuristicValue;
    }
};

// TODO: AI copied
void resetSearch(Cell(&board)[HEIGHT][WIDTH]) {
    for (auto& row : board) {
        for (Cell& c : row) {
            c.parent = Pos{};   // {-1, -1} thanks to the default member initializers
            c.child = Pos{};
            c.depth = -1;
            c.FLAG_ASTAR_VISITED = false;
            c.FLAG_ASTAR_IN_FRONTIER = false;
            c.FLAG_ASTAR_ON_SHORTEST_PATH = false;
        }
    }
}

void debugBoard(const Cell(&board)[HEIGHT][WIDTH]) {
    for (int rowIdx = 0; rowIdx < HEIGHT; ++rowIdx) {
        for (int colIdx = 0; colIdx < WIDTH; ++colIdx) {
            const Cell& cell = board[rowIdx][colIdx];

            if (cell.FLAG_ASTAR_ON_SHORTEST_PATH) {
                cerr << 'P';
            }
            else if (cell.FLAG_ASTAR_IN_FRONTIER) {
                cerr << 'F';
            }
            else if (cell.FLAG_ASTAR_VISITED) {
                cerr << 'V';
            }
            else {
                cerr << cell.cellChar;
            }
        }
        cerr << endl;
    }
}

int aStar(Cell(&board)[HEIGHT][WIDTH], const Pos& source, const Pos& target) {
    resetSearch(board);

    int shoretestPathLength = -1;

    Cell& sourceCell = board[source.rowIdx][source.colIdx];
    int heuristicValue = manhattanDistance(source, target);

    priority_queue<FrontierElement> frontier;

    FrontierElement frontierElement(source, heuristicValue);
    frontier.push(frontierElement);
    sourceCell.FLAG_ASTAR_IN_FRONTIER = true;
    sourceCell.depth = 0;

    while (frontier.size() > 0) {
#if defined(DEBUG_BOARD) && defined(REDIRECT_INPUT)
        debugBoard(board);
        cerr << endl;
        cerr << endl;
#endif // defined(DEBUG_BOARD) && defined(REDIRECT_INPUT)

        FrontierElement current = frontier.top();
        Pos currentPos(current.pos);
        Cell& currentCell(board[currentPos.rowIdx][currentPos.colIdx]);

        frontier.pop();

        if (currentCell.FLAG_ASTAR_VISITED) {
            continue;
        }

        currentCell.FLAG_ASTAR_VISITED = true;
        currentCell.FLAG_ASTAR_IN_FRONTIER = false;

        if (currentPos == target) {
            shoretestPathLength = currentCell.depth;

            Pos backtrackPos(target);
            Pos childPos;
            while (backtrackPos.isValid()) {
                Cell& currentBacktrackCell = board[backtrackPos.rowIdx][backtrackPos.colIdx];
                currentBacktrackCell.child = childPos;
                currentBacktrackCell.FLAG_ASTAR_ON_SHORTEST_PATH = true;
                childPos = backtrackPos;
                backtrackPos = currentBacktrackCell.parent;
            }

#if defined(DEBUG_BOARD) && defined(REDIRECT_INPUT)
            debugBoard(board);
            cerr << endl;
            cerr << endl;
#endif // defined(DEBUG_BOARD) && defined(REDIRECT_INPUT)

            break;
        }

        for (int dirIdx = 0; dirIdx < DIRS_COUNT; ++dirIdx) {
            Pos neighPos{ current.pos + DIR_CHANGE[dirIdx] };
            if (neighPos.isValid()) {
                Cell& neighCell = board[neighPos.rowIdx][neighPos.colIdx];
                char c = neighCell.cellChar;
                bool walkableCell = ENEMY_BOMB_TARGET != c && WALL != c && EMPTY_BOX != c && BOMB_BOX != c && RANGE_BOX != c && BOMB != c;

                const int newDepth = currentCell.depth + 1;
                // A frontier cell may be updated if we found a shorter way to it
                const bool shorterPath = !neighCell.FLAG_ASTAR_IN_FRONTIER || newDepth < neighCell.depth;

                if (walkableCell && !neighCell.FLAG_ASTAR_VISITED && shorterPath) {
                    neighCell.FLAG_ASTAR_IN_FRONTIER = true;
                    neighCell.parent = currentPos;        // re-parent to the shorter route
                    neighCell.depth = newDepth;

                    int heuristicValue = newDepth + manhattanDistance(neighPos, target);
                    FrontierElement frontierElement(neighPos, heuristicValue);
                    frontier.push(frontierElement);       // the old copy stays in the heap
                }
            }
        }
    }

    return shoretestPathLength;
}

int main() {
#ifdef REDIRECT_INPUT
    cerr << endl << endl << endl << "!!! REDIRECT_INPUT !!!" << endl << endl << endl;
    ifstream in(INPUT_FILE_NAME);
    streambuf* cinbuf = cin.rdbuf();
    cin.rdbuf(in.rdbuf());

    ofstream out(OUTPUT_FILE_NAME);
    streambuf* coutbuf = cout.rdbuf();
    cout.rdbuf(out.rdbuf());
#endif // REDIRECT_INPUT

    int width;
    int height;
    int my_id;
    cin >> width >> height >> my_id;
    cerr << width << ' ' << height << ' ' << my_id << endl;

    while (1) {
        Cell board[HEIGHT][WIDTH];

        for (int rowIdx = 0; rowIdx < HEIGHT; ++rowIdx) {
            string row;
            cin >> row;
            cerr << row << endl;

            for (int colIdx = 0; colIdx < WIDTH; ++colIdx) {
                const char cellChar = row[colIdx];
                board[rowIdx][colIdx].cellChar = cellChar;
            }
        }

        Pos playerPos;
        int playerRange = -1;

        int entities;
        cin >> entities;
        cerr << entities << endl;

        // Read all the entities first: the items come after the bombs, and an item stops
        // an explosion (the item is destroyed, the cells behind it are not hit)
        struct Entity { int type, owner, x, y, param1, param2; };
        vector<Entity> entityList;
        bool itemAt[HEIGHT][WIDTH] = {};
        for (int i = 0; i < entities; i++) {
            Entity e;
            cin >> e.type >> e.owner;
            cin >> e.x >> e.y >> e.param1 >> e.param2;
            cerr << e.type << ' ' << e.owner << ' ' << e.x << ' ' << e.y << ' ' << e.param1 << ' ' << e.param2 << endl;
            entityList.push_back(e);
            if (ITEM_TYPE == e.type) {
                itemAt[e.y][e.x] = true;
            }
        }

        for (const Entity& e : entityList) {
            const int entity_type = e.type;
            const int owner = e.owner;
            const int x = e.x;
            const int y = e.y;
            const int param2 = e.param2;

            if (PLAYER_TYPE == entity_type && my_id == owner) {
                playerPos.rowIdx = y;
                playerPos.colIdx = x;
                playerRange = param2;
            }
            else if (BOMB_TYPE == entity_type && my_id != owner) {
                int enemyBombRange = param2;
                board[y][x].cellChar = ENEMY_BOMB_TARGET;
                for (int dirIdx = 0; dirIdx < DIRS_COUNT; ++dirIdx) {
                    Pos dirPos(y, x);
                    for (int rangeIdx = 0; rangeIdx < enemyBombRange - 1; ++rangeIdx) {
                        dirPos += DIR_CHANGE[dirIdx];
                        if (!dirPos.isValid()) {
                            break;
                        }

                        char& cellChar = board[dirPos.rowIdx][dirPos.colIdx].cellChar;
                        if (EMPTY_BOX == cellChar || BOMB_BOX == cellChar || RANGE_BOX == cellChar || WALL == cellChar) {
                            break;
                        }

                        cellChar = ENEMY_BOMB_TARGET;
                        if (itemAt[dirPos.rowIdx][dirPos.colIdx]) {
                            break;    // the item is hit and stops the explosion
                        }
                    }
                }
            }

            if (BOMB_TYPE == entity_type) {
                board[y][x].cellChar = BOMB;
            }
        }

        for (int rowIdx = 0; rowIdx < HEIGHT; ++rowIdx) {
            for (int colIdx = 0; colIdx < WIDTH; ++colIdx) {
                cerr << board[rowIdx][colIdx].cellChar;
            }
            cerr << endl;
        }

        Pos target;
        int bestBoxesTargetted = -1;
        int minDistanceToTarget = INT_MAX;

        for (int rowIdx = 0; rowIdx < HEIGHT; ++rowIdx) {
            for (int colIdx = 0; colIdx < WIDTH; ++colIdx) {
                const char cellChar = board[rowIdx][colIdx].cellChar;
                const Pos cellPos = Pos{ rowIdx, colIdx };
                if (EMPTY == cellChar) {
                    int boxesInRange = 0;
                    for (int dirIdx = 0; dirIdx < DIRS_COUNT; ++dirIdx) {
                        Pos dirPos = cellPos;
                        for (int rangeIdx = 0; rangeIdx < playerRange - 1; ++rangeIdx) {
                            dirPos += DIR_CHANGE[dirIdx];
                            if (!dirPos.isValid()) {
                                break;
                            }

                            const char checkCellChar = board[dirPos.rowIdx][dirPos.colIdx].cellChar;
                            if (EMPTY_BOX == checkCellChar || BOMB_BOX == checkCellChar || RANGE_BOX == checkCellChar) {
                                ++boxesInRange;
                                break;
                            }
                            else if (WALL == checkCellChar || itemAt[dirPos.rowIdx][dirPos.colIdx]) {
                                break;    // an item stops the explosion too
                            }
                        }
                    }

                    if (boxesInRange > bestBoxesTargetted) {
                        int pathLength = aStar(board, playerPos, cellPos);
                        if (pathLength > -1) {
                            target = cellPos;
                            bestBoxesTargetted = boxesInRange;
                            minDistanceToTarget = pathLength;
                        }
                    }
                    else if (boxesInRange == bestBoxesTargetted) {
                        int pathLength = aStar(board, playerPos, cellPos);
                        if (pathLength > -1) {
                            if (pathLength < minDistanceToTarget) {
                                minDistanceToTarget = pathLength;
                                target = cellPos;
                            }
                        }
                    }
                }
            }
        }

        if (playerPos == target) {
            cout << "BOMB " << target.colIdx << ' ' << target.rowIdx << endl;
        }
        else {
            // TODO: One more A*
            //const Cell& playerCell = board[playerPos.rowIdx][playerPos.colIdx];
            //cout << "MOVE " << playerCell.child.colIdx << ' ' << playerCell.child.rowIdx << endl;
            cout << "MOVE " << target.colIdx << ' ' << target.rowIdx << endl;
        }
    }
}

//boxes = 56
//seed = 106190946
