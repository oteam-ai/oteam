import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { TerminalService } from './terminal.service';

@Controller('terminal')
@UseGuards(AuthGuard)
export class TerminalController {
  constructor(private readonly terminals: TerminalService) {}

  @Get('shells')
  listShells() {
    return this.terminals.describeShells();
  }
}
