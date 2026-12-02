import { BallConfig, BallType, BALL_META, COLOR_BALL_ORDER } from './constants';

export type GameState = 'AIMING' | 'CHARGING' | 'SHOOTING' | 'ROLLING' | 'BALL_IN_HAND' | 'GAME_OVER';

export interface TurnOutcome {
  shooterIndex: 0 | 1;
  foul: boolean;
  foulPoints: number;
  gainedPoints: number;
  breakPoints: number;
  pottedText: string;
  message: string;
  nextTargetLabel: string;
  needRespotTypes: BallType[];
  cueBallInHand: boolean;
  switchPlayer: boolean;
  gameOver: boolean;
}

export class SnookerRules {
  public scores: [number, number] = [0, 0];
  public currentPlayer: 0 | 1 = 0;
  public currentBreak = 0;
  public targetMode: 'RED' | 'ANY_COLOR' | BallType = 'RED';
  public state: GameState = 'AIMING';

  private firstHitType: BallType | null = null;
  private pottedInTurn: BallConfig[] = [];

  public reset() {
    this.scores = [0, 0];
    this.currentPlayer = 0;
    this.currentBreak = 0;
    this.targetMode = 'RED';
    this.state = 'AIMING';
    this.resetTurnTracking();
  }

  public resetTurnTracking() {
    this.firstHitType = null;
    this.pottedInTurn = [];
  }

  public recordFirstHit(type: BallType) {
    if (!this.firstHitType && type !== 'CUE') {
      this.firstHitType = type;
    }
  }

  public recordPocket(ball: BallConfig) {
    this.pottedInTurn.push(ball);
  }

  public getTargetLabel(): string {
    if (this.targetMode === 'RED') return '红球';
    if (this.targetMode === 'ANY_COLOR') return '任意彩球';
    return BALL_META[this.targetMode].name;
  }

  private isValidTarget(type: BallType): boolean {
    if (type === 'CUE') return false;
    if (this.targetMode === 'RED') return type === 'RED';
    if (this.targetMode === 'ANY_COLOR') return type !== 'RED';
    return type === this.targetMode;
  }

  private formatPottedText(balls: BallConfig[]): string {
    if (balls.length === 0) return '无进袋球';
    const counts = new Map<string, number>();
    for (const b of balls) {
      counts.set(b.name, (counts.get(b.name) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, cnt]) => (cnt > 1 ? `${name}×${cnt}` : name))
      .join('、');
  }

  public evaluateTurn(
    remainingRedsCount: number,
    remainingColors: BallType[]
  ): TurnOutcome {
    const shooterIndex = this.currentPlayer;
    const cuePotted = this.pottedInTurn.some((b) => b.type === 'CUE');
    const nonCuePotted = this.pottedInTurn.filter((b) => b.type !== 'CUE');
    const pottedText = this.formatPottedText(this.pottedInTurn);

    let foul = false;
    let foulPoints = 4;
    let message = '';

    if (cuePotted) {
      foul = true;
      message = '犯规：白球落袋';
    } else if (!this.firstHitType) {
      foul = true;
      message = '犯规：未击中任何球';
    } else if (!this.isValidTarget(this.firstHitType)) {
      foul = true;
      foulPoints = Math.max(4, BALL_META[this.firstHitType].points);
      message = `犯规：误击${BALL_META[this.firstHitType].name}`;
    } else {
      for (const b of nonCuePotted) {
        if (!this.isValidTarget(b.type)) {
          foul = true;
          foulPoints = Math.max(foulPoints, BALL_META[b.type].points);
          message = `犯规：误进${b.name}`;
        }
      }
      if (!foul && this.targetMode === 'ANY_COLOR' && nonCuePotted.length > 1) {
        foul = true;
        for (const b of nonCuePotted) {
          foulPoints = Math.max(foulPoints, b.points);
        }
        message = '犯规：同时打进多颗彩球';
      }
    }

    const needRespotTypes: BallType[] = [];
    for (const b of nonCuePotted) {
      if (b.type !== 'RED') {
        if (
          remainingRedsCount > 0 ||
          foul ||
          (remainingRedsCount === 0 && this.targetMode === 'ANY_COLOR')
        ) {
          if (!needRespotTypes.includes(b.type)) {
            needRespotTypes.push(b.type);
          }
        }
      }
    }

    const colorsAfterRespot = Array.from(new Set([...remainingColors, ...needRespotTypes]));

    if (foul) {
      const opponent: 0 | 1 = shooterIndex === 0 ? 1 : 0;
      this.scores[opponent] += foulPoints;
      this.currentPlayer = opponent;
      this.currentBreak = 0;
      this.advanceTargetAfterTurn(remainingRedsCount, colorsAfterRespot, false);

      return {
        shooterIndex,
        foul: true,
        foulPoints,
        gainedPoints: 0,
        breakPoints: 0,
        pottedText,
        message: `${message}，对手 +${foulPoints} 分`,
        nextTargetLabel: this.getTargetLabel(),
        needRespotTypes,
        cueBallInHand: cuePotted,
        switchPlayer: true,
        gameOver: false,
      };
    }

    if (nonCuePotted.length > 0) {
      let gained = 0;
      for (const b of nonCuePotted) {
        gained += b.points;
      }
      this.scores[shooterIndex] += gained;
      this.currentBreak += gained;

      const wasAnyColor = this.targetMode === 'ANY_COLOR';
      this.advanceTargetAfterTurn(remainingRedsCount, colorsAfterRespot, true, wasAnyColor);

      const isGameOver = remainingRedsCount === 0 && colorsAfterRespot.length === 0;
      if (isGameOver) {
        const winner =
          this.scores[0] > this.scores[1]
            ? '选手一获胜！'
            : this.scores[1] > this.scores[0]
            ? '选手二获胜！'
            : '平局！';
        return {
          shooterIndex,
          foul: false,
          foulPoints: 0,
          gainedPoints: gained,
          breakPoints: this.currentBreak,
          pottedText,
          message: `清台结束，${winner}`,
          nextTargetLabel: '已结束',
          needRespotTypes: [],
          cueBallInHand: false,
          switchPlayer: false,
          gameOver: true,
        };
      }

      return {
        shooterIndex,
        foul: false,
        foulPoints: 0,
        gainedPoints: gained,
        breakPoints: this.currentBreak,
        pottedText,
        message: `打进 ${pottedText}，本杆 +${gained} 分`,
        nextTargetLabel: this.getTargetLabel(),
        needRespotTypes,
        cueBallInHand: false,
        switchPlayer: false,
        gameOver: false,
      };
    }

    // 未进袋也未犯规 -> 换人
    this.currentPlayer = shooterIndex === 0 ? 1 : 0;
    this.currentBreak = 0;
    this.advanceTargetAfterTurn(remainingRedsCount, colorsAfterRespot, false);

    return {
      shooterIndex,
      foul: false,
      foulPoints: 0,
      gainedPoints: 0,
      breakPoints: 0,
      pottedText: '未进袋',
      message: '未进球，交换球权',
      nextTargetLabel: this.getTargetLabel(),
      needRespotTypes: [],
      cueBallInHand: false,
      switchPlayer: true,
      gameOver: false,
    };
  }

  private advanceTargetAfterTurn(
    remainingRedsCount: number,
    colorsAfterRespot: BallType[],
    scored: boolean,
    wasAnyColorAfterLastRed = false
  ) {
    if (scored && this.targetMode === 'RED') {
      this.targetMode = 'ANY_COLOR';
      return;
    }

    if (remainingRedsCount > 0) {
      this.targetMode = 'RED';
      return;
    }

    if (wasAnyColorAfterLastRed) {
      this.targetMode = this.findNextColor(colorsAfterRespot);
      return;
    }

    this.targetMode = this.findNextColor(colorsAfterRespot);
  }

  private findNextColor(colors: BallType[]): BallType {
    for (const c of COLOR_BALL_ORDER) {
      if (colors.includes(c)) return c;
    }
    return 'BLACK';
  }
}