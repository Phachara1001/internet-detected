//go:build windows

package main

import (
	"log"

	"contest-agent/internal/client"

	"golang.org/x/sys/windows/svc"
)

const serviceName = "ContestAgent"

type agentService struct {
	agent *client.Agent
}

func (s *agentService) Execute(_ []string, req <-chan svc.ChangeRequest, status chan<- svc.Status) (bool, uint32) {
	const accepted = svc.AcceptStop | svc.AcceptShutdown
	status <- svc.Status{State: svc.StartPending}

	done := make(chan struct{})
	go func() {
		s.agent.Run()
		close(done)
	}()

	status <- svc.Status{State: svc.Running, Accepts: accepted}

	for {
		select {
		case <-done:
			status <- svc.Status{State: svc.Stopped}
			return false, 0
		case c := <-req:
			switch c.Cmd {
			case svc.Interrogate:
				status <- c.CurrentStatus
			case svc.Stop, svc.Shutdown:
				status <- svc.Status{State: svc.StopPending}
				reason := "SERVICE_STOP"
				if c.Cmd == svc.Shutdown {
					reason = "SYSTEM_SHUTDOWN"
				}
				s.agent.Stop(reason, "Windows service stop/shutdown requested")
				<-done
				status <- svc.Status{State: svc.Stopped}
				return false, 0
			}
		}
	}
}

func runAsServiceIfApplicable(agent *client.Agent) bool {
	isSvc, err := svc.IsWindowsService()
	if err != nil || !isSvc {
		return false
	}
	if err := svc.Run(serviceName, &agentService{agent: agent}); err != nil {
		log.Printf("[service] svc.Run failed: %v", err)
	}
	return true
}
