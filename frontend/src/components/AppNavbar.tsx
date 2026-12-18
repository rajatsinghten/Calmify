import { useMemo } from "react";
import animalAvatar from "animal-avatar-generator";
import { NavLink, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { 
  Home, 
  MessageCircle, 
  Users, 
  Archive, 
  BookOpen, 
  Star, 
  Settings,
  BarChart3,
  UserCheck,
  TrendingUp,
  Calendar,
  AlertTriangle,
  Heart,
  LogOut,
  User,
  Shield,
  Clock,
  FileText,
  Brain
} from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { displayName } from "@/lib/displayName";

interface AppNavbarProps {
  currentRole: string;
}

const roleConfigs = {
  patient: {
    title: "Patient",
    icon: User,
    items: [
      { title: "AI Chatbot", url: "/chatbot", icon: MessageCircle },
      { title: "My Sessions", url: "/my-sessions", icon: Clock },
      { title: "Peer Support", url: "/peer/request", icon: Users },
      { title: "Counselor Sessions", url: "/counselor/request", icon: UserCheck },
      { title: "Take Assessment", url: "/assessment", icon: FileText },
      { title: "Meditation", url: "/meditation", icon: Brain },
      { title: "Crisis Help", url: "/crisis", icon: AlertTriangle },
    ]
  },
  peer: {
    title: "Peer Volunteer",
    icon: UserCheck,
    items: [
      { title: "Dashboard", url: "/dashboard", icon: Home },
      { title: "Available Sessions", url: "/peer/available", icon: MessageCircle },
      { title: "My Sessions", url: "/my-sessions", icon: Clock },
      { title: "Resources", url: "/peer/resources", icon: BookOpen },
      { title: "Crisis Help", url: "/crisis", icon: AlertTriangle },
    ]
  },
  counselor: {
    title: "Counselor",
    icon: Heart,
    items: [
      { title: "Dashboard", url: "/dashboard", icon: Home },
      { title: "Available Sessions", url: "/counselor/available", icon: MessageCircle },
      { title: "My Sessions", url: "/my-sessions", icon: Clock },
      { title: "Notes & Records", url: "/counselor/notes", icon: FileText },
      { title: "Crisis Help", url: "/crisis", icon: AlertTriangle },
    ]
  },
  admin: {
    title: "Administrator",
    icon: Settings,
    items: [
      { title: "Analytics Dashboard", url: "/admin/analytics", icon: BarChart3 },
      { title: "User Management", url: "/admin/users", icon: Users },
      { title: "System Stats", url: "/admin/stats", icon: TrendingUp },
      { title: "Content Moderation", url: "/admin/moderation", icon: Shield },
      { title: "Crisis Management", url: "/admin/crisis", icon: AlertTriangle },
      { title: "Settings", url: "/admin/settings", icon: Settings },
    ]
  }
};

export function AppNavbar({ currentRole }: AppNavbarProps) {
  const { user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const roleConfig = roleConfigs[currentRole as keyof typeof roleConfigs] || roleConfigs.patient;
  const IconComponent = roleConfig.icon;
  const avatarSeed = user && !user.isAnonymous ? user._id : undefined;
  const profilePicture = useMemo(() => avatarSeed
    ? `data:image/svg+xml,${encodeURIComponent(animalAvatar(avatarSeed, { size: 96, blackout: false }))}`
    : undefined, [avatarSeed]);

  // Find current page title
  const getCurrentPageTitle = () => {
    const currentPath = location.pathname;
    for (const item of roleConfig.items) {
      if (item.url === currentPath) {
        return item.title;
      }
    }
    if (currentPath === '/crisis') return 'Emergency Help';
    if (currentPath === '/') return 'Home';
    return roleConfig.title;
  };

  const getRoleDisplayName = () => {
    if (!isAuthenticated || !user) return 'Calmify';
    
    switch (user.role) {
      case 'patient':
        return 'Patient';
      case 'peer':
        return 'Peer Volunteer';
      case 'counselor':
        return 'Counselor';
      case 'admin':
        return 'Admin';
      default:
        return 'Calmify';
    }
  };

  const getUserDisplayName = () => {
    if (!user) return 'Calmify';
    return displayName(user);
  };

  const handleHomeClick = () => {
    if (!isAuthenticated || !user) {
      navigate('/');
      return;
    }

    // Route authenticated users based on their role
    switch (user.role) {
      case 'patient':
        navigate('/chatbot');
        break;
      case 'peer':
      case 'counselor':
        navigate('/dashboard');
        break;
      case 'admin':
        navigate('/admin/analytics');
        break;
      default:
        navigate('/');
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
      navigate('/login');
    } catch (error) {
      console.error('Logout failed:', error);
    }
  };

  return (
    <nav className="bg-card border-b border-border px-4 py-3 sticky top-0 z-50">
      <div className="flex items-center justify-between">
        {/* Left side - Logo/Brand */}
        <button
          onClick={handleHomeClick}
          className="flex items-center gap-2.5 sm:gap-3 hover:bg-primary/10 rounded-lg p-1.5 sm:p-2 -m-2 transition-colors duration-200 group text-left"
          title="Click to go to home page"
        >
          {profilePicture ? (
            <Avatar className="h-9 w-9 border border-[var(--color-rule)]">
              <AvatarImage src={profilePicture} alt="" />
              <AvatarFallback>{getUserDisplayName().slice(0, 1).toUpperCase()}</AvatarFallback>
            </Avatar>
          ) : (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 transition-colors group-hover:bg-primary/20">
              <IconComponent className="h-5 w-5 text-primary" />
            </div>
          )}
          <div className="flex flex-col text-left justify-center min-w-0">
            <h2 className="font-semibold text-foreground group-hover:text-primary transition-colors duration-200 text-sm leading-tight truncate">
              {getUserDisplayName()}
            </h2>
            <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium text-left leading-none mt-0.5">
              {getRoleDisplayName()}
            </p>
          </div>
        </button>

        {/* Center - Quick Actions */}
        <div className="hidden md:flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate('/crisis')}
            className="text-destructive hover:bg-destructive/10"
          >
            <AlertTriangle className="h-4 w-4 mr-2" />
            Emergency Help
          </Button>
          <Button
            variant="ghost"
            size="sm"
            asChild
          >
            <a href="tel:112" className="flex items-center">
              <AlertTriangle className="h-3 w-3 mr-2" />
              Crisis Line: 112
            </a>
          </Button>
        </div>

        {/* Right side - Menu Dropdown */}
        <div className="flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Settings" className="rounded-full">
                <Settings className="h-5 w-5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="bottom" className="w-56 mt-1">
              <DropdownMenuLabel>Settings</DropdownMenuLabel>
              <DropdownMenuSeparator />
              
              {/* Navigation Items */}
              {roleConfig.items.map((item, index) => {
                const ItemIcon = item.icon;
                return (
                  <DropdownMenuItem key={`${item.url}-${item.title}-${index}`} asChild>
                    <NavLink
                      to={item.url}
                      className="flex items-center gap-3 w-full"
                    >
                      <ItemIcon className="h-4 w-4" />
                      <span>{item.title}</span>
                    </NavLink>
                  </DropdownMenuItem>
                );
              })}
              
              <DropdownMenuSeparator />
              
              {/* Quick Actions for Mobile */}
              <div className="md:hidden">
                <DropdownMenuItem asChild>
                  <NavLink to="/crisis" className="flex items-center gap-3 w-full text-destructive">
                    <AlertTriangle className="h-4 w-4" />
                    <span>Emergency Help</span>
                  </NavLink>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href="tel:112" className="flex items-center gap-3 w-full">
                    <AlertTriangle className="h-3 w-3" />
                    <span>Crisis Line: 112</span>
                  </a>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </div>
              
              {location.pathname === '/chatbot' && (
                <DropdownMenuItem asChild>
                  <a href="https://icons8.com/" target="_blank" rel="noopener noreferrer">
                    Dr. Sarah image credit
                  </a>
                </DropdownMenuItem>
              )}

              {/* Home Link */}
              <DropdownMenuItem asChild>
                <NavLink to="/" className="flex items-center gap-3 w-full">
                  <Home className="h-4 w-4" />
                  <span>Home</span>
                </NavLink>
              </DropdownMenuItem>
              
              <DropdownMenuSeparator />
              
              {/* Auth Actions */}
              {isAuthenticated ? (
                <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive">
                  <LogOut className="h-4 w-4 mr-3" />
                  {user?.isAnonymous ? "End Session" : "Logout"}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onClick={() => navigate('/login')}>
                  <User className="h-4 w-4 mr-3" />
                  Login
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </nav>
  );
}